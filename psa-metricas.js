/* ============================================================================
   psa-metricas.js — os números do mapa vêm de uma planilha do Google
   ----------------------------------------------------------------------------
   COMO FUNCIONA
     Você edita a planilha. O site lê e mostra. Só isso.
     Quem pode alterar é quem tem acesso de edição à planilha, controlado pelo
     compartilhamento do Drive, como qualquer outro arquivo de vocês.

   COMO INSTALAR
     Uma linha no index.html, DEPOIS da linha do psa-app.js:

         <script src="psa-app.js"></script>
         <script src="psa-metricas.js"></script>

     Depois cole o código da planilha em CONFIG.planilha, aqui embaixo.
     O passo a passo completo está em METRICAS-PLANILHA.md.

   SE ALGO FALHAR
     Sem internet, planilha fora do ar, código errado, aba renomeada, célula
     com texto no lugar de número: este arquivo desiste em silêncio e o mapa
     segue mostrando os números escritos no CONFIG do psa-app.js. O site não
     quebra por causa da planilha.

   O QUE ELE RECUSA
     Valor incoerente é descartado e o mapa fica com o número anterior, com um
     aviso no console do navegador (F12). Isso evita que um erro de digitação
     na planilha vire um gráfico errado no ar:
       - área verde maior que a área total
       - área de um grupo maior que a do programa inteiro
       - percentual fora de 0 a 100
       - área verde contratada maior que a área verde
       - mês fora do formato MM/AAAA
   ========================================================================== */

(function () {
  'use strict';

  /* ==========================================================================
     1. CONFIGURAÇÃO
     ========================================================================== */

  var CONFIG = {

    /* O código da planilha. Está no endereço dela, entre /d/ e /edit:
       docs.google.com/spreadsheets/d/>>>ESTE_PEDAÇO_AQUI<<</edit        */
    planilha: '1IyqFgq555-6M84pMh3OhTcQtpAbwlO52QmUjbqDfNjw',

    /* Nomes das abas. Se renomear uma aba na planilha, troque aqui também. */
    abas: {
      metricas:   'Métricas',
      linha:      'Linha do tempo',
      pagamentos: 'Pagamentos'
    },

    /* Guarda a última leitura no navegador, para a página abrir instantânea
       mesmo enquanto a planilha responde. Em minutos. 0 desliga.           */
    cacheMinutos: 10,

    /* Mostra no console do navegador o que foi lido. Deixe true enquanto
       estiver ajustando a planilha; depois pode deixar como está.          */
    registrarNoConsole: true
  };

  /* Campos que o mapa aceita, com o tipo esperado. Chave na planilha ->
     caminho dentro do CONFIG.manual do psa-app.js. */
  var CAMPOS = [
    'aderidas.propriedades', 'aderidas.area', 'aderidas.verde',
    'aderidas.mediaArea', 'aderidas.mediaVerde', 'aderidas.pctVerde',
    'processo.propriedades', 'processo.area', 'processo.verde',
    'processo.mediaArea', 'processo.mediaVerde', 'processo.pctVerde',
    'interessadas.propriedades', 'interessadas.area', 'interessadas.verde',
    'interessadas.mediaArea', 'interessadas.mediaVerde', 'interessadas.pctVerde',
    'valorMedioPorHa',
    'graficoGeral.total', 'graficoGeral.verde',
    'graficoCredenciado.propriedades', 'graficoCredenciado.total',
    'graficoCredenciado.verde', 'graficoCredenciado.verdeContratada'
  ];

  /* ==========================================================================
     2. UTILITÁRIOS
     ========================================================================== */

  function log() {
    if (!CONFIG.registrarNoConsole) return;
    var a = Array.prototype.slice.call(arguments);
    a.unshift('psa-metricas:');
    console.log.apply(console, a);
  }

  function alerta() {
    var a = Array.prototype.slice.call(arguments);
    a.unshift('psa-metricas:');
    console.warn.apply(console, a);
  }

  function semAcento(s) {
    return String(s === null || s === undefined ? '' : s)
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .toLowerCase().replace(/[^a-z0-9]/g, '');
  }

  /* Número no padrão brasileiro, que é como a planilha devolve com o idioma
     em português:
       "3.192,73" -> 3192.73      "10.840" -> 10840      "201,759" -> 201.759
       "3.5"      -> 3.5          vazio    -> null (devolve ao cálculo do mapa) */
  function lerNumero(txt) {
    if (txt === null || txt === undefined) return null;
    var s = String(txt).trim().replace(/\s| /g, '').replace(/^R\$/i, '').replace(/%$/, '');
    if (s === '' || s === '-') return null;
    var neg = /^-/.test(s);
    if (neg) s = s.slice(1);
    if (s.indexOf(',') > -1) {
      s = s.replace(/\./g, '').replace(',', '.');
    } else if (/^\d{1,3}(\.\d{3})+$/.test(s)) {
      s = s.replace(/\./g, '');
    }
    var n = parseFloat(s);
    if (!isFinite(n)) return null;
    return neg ? -n : n;
  }

  /* Leitor de CSV que respeita aspas, porque com vírgula decimal o Google
     devolve "3.192,73" entre aspas e um split(',') partiria o número. */
  function lerCSV(texto) {
    var linhas = [], campo = '', linha = [], dentro = false;
    var t = String(texto).replace(/\r\n/g, '\n').replace(/\r/g, '\n');

    for (var i = 0; i < t.length; i++) {
      var c = t.charAt(i);
      if (dentro) {
        if (c === '"') {
          if (t.charAt(i + 1) === '"') { campo += '"'; i++; }
          else dentro = false;
        } else campo += c;
      } else if (c === '"') {
        dentro = true;
      } else if (c === ',') {
        linha.push(campo); campo = '';
      } else if (c === '\n') {
        linha.push(campo); linhas.push(linha); linha = []; campo = '';
      } else {
        campo += c;
      }
    }
    if (campo !== '' || linha.length) { linha.push(campo); linhas.push(linha); }
    return linhas.filter(function (l) {
      return l.some(function (c) { return String(c).trim() !== ''; });
    });
  }

  /* Acha a coluna pelo nome do cabeçalho, ignorando acento e maiúscula.
     Assim mover ou renomear levemente uma coluna não quebra a leitura. */
  function acharColuna(cabecalho, nomes) {
    for (var i = 0; i < cabecalho.length; i++) {
      var h = semAcento(cabecalho[i]);
      for (var j = 0; j < nomes.length; j++) {
        if (h === nomes[j] || h.indexOf(nomes[j]) === 0) return i;
      }
    }
    return -1;
  }

  function endereco(aba) {
    return 'https://docs.google.com/spreadsheets/d/' + CONFIG.planilha +
      '/gviz/tq?tqx=out:csv&sheet=' + encodeURIComponent(aba) +
      '&_=' + Date.now();
  }

  function buscar(aba) {
    return fetch(endereco(aba), { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('aba "' + aba + '" respondeu ' + r.status);
      return r.text();
    }).then(function (t) {
      /* Planilha sem compartilhamento devolve uma página de login em HTML. */
      if (/^\s*</.test(t)) {
        throw new Error('aba "' + aba + '" não está pública. ' +
          'Compartilhe a planilha como "qualquer pessoa com o link pode ver".');
      }
      return lerCSV(t);
    });
  }

  /* ==========================================================================
     3. MONTAGEM DOS NÚMEROS
     ========================================================================== */

  function lerAbaMetricas(linhas) {
    if (!linhas.length) return {};
    var cab = linhas[0];
    var iChave = acharColuna(cab, ['chave']);
    var iValor = acharColuna(cab, ['valor']);
    if (iChave < 0 || iValor < 0) {
      throw new Error('a aba de métricas precisa ter as colunas "Chave" e "Valor".');
    }

    var dados = {}, vistas = {};
    linhas.slice(1).forEach(function (l) {
      var chave = String(l[iChave] || '').trim();
      if (!chave) return;
      if (CAMPOS.indexOf(chave) === -1) {
        alerta('chave desconhecida ignorada:', chave);
        return;
      }
      if (vistas[chave]) { alerta('chave repetida, valendo a primeira:', chave); return; }
      vistas[chave] = true;

      var valor = lerNumero(l[iValor]);
      var partes = chave.split('.');
      if (partes.length === 1) {
        dados[partes[0]] = valor;
      } else {
        dados[partes[0]] = dados[partes[0]] || {};
        dados[partes[0]][partes[1]] = valor;
      }
    });
    return dados;
  }

  function lerAbaLista(linhas, colA, colB, nomeA, nomeB, padrao) {
    if (!linhas.length) return null;
    var cab = linhas[0];
    var iA = acharColuna(cab, colA);
    var iB = acharColuna(cab, colB);
    if (iA < 0 || iB < 0) {
      throw new Error('faltam as colunas "' + colA[0] + '" e "' + colB[0] + '".');
    }
    var itens = [];
    linhas.slice(1).forEach(function (l) {
      var a = String(l[iA] || '').trim();
      var b = lerNumero(l[iB]);
      if (a === '' && b === null) return;

      /* Linhas de apoio da planilha — "Total", notas, legendas — não casam
         com o padrão da primeira coluna e são puladas sem reclamar. */
      if (padrao && !padrao.test(a)) return;

      if (a === '' || b === null) {
        alerta('linha incompleta ignorada:', l.join(' | '));
        return;
      }
      var item = {};
      item[nomeA] = a;
      item[nomeB] = b;
      itens.push(item);
    });
    return itens.length ? itens : null;
  }

  /* ==========================================================================
     4. CONFERÊNCIA — descarta o que não fecha, em vez de pôr no ar
     ========================================================================== */

  function conferir(dados) {
    var recusados = [];
    var totalPrograma = (dados.graficoGeral || {}).total;

    function recusar(caminho, motivo) {
      var p = caminho.split('.');
      if (p.length === 1) delete dados[p[0]];
      else if (dados[p[0]]) delete dados[p[0]][p[1]];
      recusados.push(caminho + ' — ' + motivo);
    }

    function bloco(nome, b) {
      if (!b) return;
      if (b.verde != null && b.area != null && b.verde > b.area) {
        recusar(nome + '.verde', 'área verde maior que a área total');
      }
      if (b.area != null && totalPrograma != null && b.area > totalPrograma) {
        recusar(nome + '.area', 'maior que a área do programa inteiro');
      }
      if (b.pctVerde != null && (b.pctVerde < 0 || b.pctVerde > 100)) {
        recusar(nome + '.pctVerde', 'fora de 0 a 100');
      }
      if (b.pctVerde != null && b.area && b.verde != null) {
        var real = (b.verde / b.area) * 100;
        if (Math.abs(real - b.pctVerde) > 1) {
          recusar(nome + '.pctVerde', 'não bate com verde ÷ área, que dá ' + real.toFixed(2) + '%');
        }
      }
    }

    ['aderidas', 'processo', 'interessadas'].forEach(function (g) { bloco(g, dados[g]); });

    var c = dados.graficoCredenciado;
    if (c) {
      bloco('graficoCredenciado', c);
      if (c.verdeContratada != null && c.verde != null && c.verdeContratada > c.verde) {
        recusar('graficoCredenciado.verdeContratada', 'maior que a área verde');
      }
    }

    var gg = dados.graficoGeral;
    if (gg && gg.verde != null && gg.total != null && gg.verde > gg.total) {
      recusar('graficoGeral.verde', 'maior que a área total do programa');
    }

    if (Array.isArray(dados.graficoLinha)) {
      var bons = dados.graficoLinha.filter(function (p) {
        if (!/^\d{2}\/\d{4}$/.test(p.mes)) {
          recusados.push('linha do tempo "' + p.mes + '" — mês fora do formato MM/AAAA');
          return false;
        }
        return true;
      });
      dados.graficoLinha = bons.length ? bons : null;
    }

    return recusados;
  }

  /* ==========================================================================
     5. ENTREGA AO MAPA
     ========================================================================== */

  function entregar(dados) {
    function tenta() {
      if (window.psaApp && typeof window.psaApp.aplicarMetricas === 'function') {
        window.psaApp.aplicarMetricas(dados);
        return true;
      }
      return false;
    }
    if (tenta()) return;
    document.addEventListener('psa:pronto', tenta, { once: true });
    var n = 0;
    var t = setInterval(function () { if (tenta() || ++n > 40) clearInterval(t); }, 250);
  }

  /* ==========================================================================
     6. CACHE LOCAL — só para a página abrir sem esperar o Google
     ========================================================================== */

  var CHAVE_CACHE = 'psa-metricas-cache';

  function lerCache() {
    if (!CONFIG.cacheMinutos) return null;
    try {
      var c = JSON.parse(localStorage.getItem(CHAVE_CACHE) || 'null');
      if (!c || !c.em || !c.dados) return null;
      if (Date.now() - c.em > CONFIG.cacheMinutos * 60000) return null;
      return c.dados;
    } catch (e) { return null; }
  }

  function gravarCache(dados) {
    if (!CONFIG.cacheMinutos) return;
    try {
      localStorage.setItem(CHAVE_CACHE, JSON.stringify({ em: Date.now(), dados: dados }));
    } catch (e) {}
  }

  /* ==========================================================================
     7. INICIALIZAÇÃO
     ========================================================================== */

  function configurado() {
    return CONFIG.planilha && CONFIG.planilha.indexOf('COLE_AQUI') === -1;
  }

  function iniciar() {
    if (!configurado()) {
      alerta('planilha não configurada. O mapa segue com os números do psa-app.js. ' +
        'Cole o código da planilha em CONFIG.planilha.');
      return;
    }

    /* Primeiro o que estiver guardado, para não esperar. */
    var cache = lerCache();
    if (cache) { log('usando a leitura guardada enquanto busca a atual'); entregar(cache); }

    Promise.all([
      buscar(CONFIG.abas.metricas),
      buscar(CONFIG.abas.linha).catch(function (e) { alerta(e.message); return null; }),
      buscar(CONFIG.abas.pagamentos).catch(function (e) { alerta(e.message); return null; })
    ]).then(function (r) {
      var dados = lerAbaMetricas(r[0]);

      if (r[1]) {
        dados.graficoLinha = lerAbaLista(r[1], ['mes'], ['total'],
          'mes', 'total', /^\d{1,2}\/\d{4}$/);
      }
      if (r[2]) {
        dados.graficoPagamentos = lerAbaLista(r[2], ['ano'], ['valor'],
          'ano', 'valor', /^\d{4}$/);
      }

      var recusados = conferir(dados);
      if (recusados.length) {
        alerta('valores recusados na planilha:\n  ' + recusados.join('\n  '));
      }

      log('lido da planilha:', dados);
      gravarCache(dados);
      entregar(dados);
    }).catch(function (e) {
      alerta('não foi possível ler a planilha —', e.message);
      alerta('o mapa está mostrando os números escritos no psa-app.js.');
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', iniciar);
  } else {
    iniciar();
  }
})();
