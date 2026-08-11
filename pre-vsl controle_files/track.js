/**
 * Tracking de funil de quiz — um script só, serve todos os funis.
 *
 *   <script src="https://SEU-PAINEL/track.js" data-funil="bumbumflix"></script>
 *
 * O `data-funil` é a ÚNICA coisa que muda de um funil pro outro. Ele é o que
 * separa BumbumFlix de Calistenia de Emagrecimento no painel, então tem que
 * ser o mesmo em todas as páginas daquele funil.
 *
 * Duas formas de marcar as etapas — dá pra misturar:
 *
 *   A) Sem escrever JS, por atributo no HTML:
 *        <button data-bum-etapa="checkout">Quero começar</button>
 *        <section data-bum-ver="pergunta-3">…</section>
 *        <button data-bum-pergunta="objetivo" data-bum-resposta="Perder peso">…</button>
 *
 *   B) Chamando no código:
 *        bumTrack('pergunta-1')
 *        bumAnswer('objetivo', 'Perder peso')
 *        bumAnswer('areas', ['Glúteo', 'Abdômen'])     // múltipla escolha
 *
 * A sessão dura enquanto a aba estiver aberta (sessionStorage) e cada etapa
 * conta UMA vez por sessão — recarregar a página não infla o número.
 *
 * Para conferir a instalação, ligue o modo verboso e olhe o console:
 *   <script src="…/track.js" data-funil="bumbumflix" data-debug="1"></script>
 */
(function () {
  var script = document.currentScript;
  if (!script) return;

  var funil = (script.getAttribute("data-funil") || "").trim().toLowerCase();
  var DEBUG = script.getAttribute("data-debug") === "1";

  function log() {
    if (!DEBUG || !window.console) return;
    var args = ["[bumTrack]"].concat([].slice.call(arguments));
    console.log.apply(console, args);
  }
  function aviso(msg) {
    if (window.console) console.warn("[bumTrack] " + msg);
  }

  if (!funil) {
    aviso("falta data-funil no <script> — nada será enviado");
    return;
  }
  // Mesma regra do servidor: slug inválido é rejeitado lá e o dev ficaria
  // olhando pro painel vazio sem saber por quê. Melhor gritar aqui.
  if (!/^[a-z0-9_-]{2,40}$/.test(funil)) {
    aviso('data-funil="' + funil + '" é inválido — use letras minúsculas, números, - ou _');
    return;
  }

  // o endpoint mora no mesmo domínio de onde este script veio
  var endpoint = new URL("/api/track", script.src).href;

  function sessionId() {
    try {
      var k = "bum_sid";
      var v = sessionStorage.getItem(k);
      if (!v) {
        v = (Date.now().toString(36) + Math.random().toString(36).slice(2, 10));
        sessionStorage.setItem(k, v);
      }
      return v;
    } catch (e) {
      return "nostorage-" + Math.random().toString(36).slice(2, 12);
    }
  }

  /**
   * UTMs da ENTRADA da sessão. Capturadas uma vez e congeladas — se a pessoa
   * navegar por um link interno sem utm, as originais continuam valendo.
   * Normalizadas (decode, trim, minúscula) pra "Facebook" e "facebook" não
   * virarem duas origens no relatório.
   */
  var UTMS = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"];
  function utms() {
    var k = "bum_utms";
    try {
      var salvo = sessionStorage.getItem(k);
      if (salvo) return JSON.parse(salvo);
    } catch (e) { /* storage bloqueado ou json inválido */ }

    var q = new URLSearchParams(location.search);
    var out = {};
    for (var i = 0; i < UTMS.length; i++) {
      var v = q.get(UTMS[i]);
      if (v) {
        try { v = decodeURIComponent(v); } catch (e) { /* já decodificado */ }
        v = v.trim().toLowerCase();
        if (v) out[UTMS[i]] = v;
      }
    }
    try { sessionStorage.setItem(k, JSON.stringify(out)); } catch (e) { /* ok */ }
    return out;
  }

  /**
   * Página do evento: host + path, SEM query string (a query traz as UTMs e
   * explodiria a cardinalidade). É o que identifica qual quiz é qual quando
   * existem dezenas deles, sem precisar configurar nada por página.
   */
  function pagina() {
    try {
      return (location.host + location.pathname).replace(/\/+$/, "").slice(0, 200);
    } catch (e) {
      return null;
    }
  }

  function device() {
    var w = window.innerWidth || 1024;
    if (w < 768) return "mobile";
    if (w < 1024) return "tablet";
    return "desktop";
  }

  var sid = sessionId();
  var utm = utms();
  var dev = device();
  var enviadas = {};   // etapa -> true, evita repetir na mesma página
  var contador = 0;

  function envia(etapa, ordem, resposta) {
    var corpo = {
      funil: funil,
      etapa: etapa,
      ordem: typeof ordem === "number" ? ordem : contador,
      session_id: sid,
      device: dev,
      pagina: pagina(),
      utm_source: utm.utm_source || null,
      utm_medium: utm.utm_medium || null,
      utm_campaign: utm.utm_campaign || null,
      utm_content: utm.utm_content || null,
      utm_term: utm.utm_term || null,
      resposta: resposta || null,
    };
    log("enviando", corpo);
    var payload = JSON.stringify(corpo);

    // sendBeacon sobrevive à navegação (a pessoa clica e sai na mesma hora) e,
    // como vai text/plain, não dispara preflight de CORS.
    try {
      if (navigator.sendBeacon &&
          navigator.sendBeacon(endpoint, new Blob([payload], { type: "text/plain" }))) {
        return;
      }
    } catch (e) { /* cai no fetch */ }
    try {
      fetch(endpoint, { method: "POST", body: payload, keepalive: true, mode: "cors" });
    } catch (e) { /* tracking nunca quebra a página */ }
  }

  /** Marca que a sessão chegou nesta etapa. Uma vez por etapa. */
  window.bumTrack = function (etapa, ordem) {
    etapa = String(etapa == null ? "" : etapa).trim();
    if (!etapa || enviadas[etapa]) return;
    enviadas[etapa] = true;
    contador += 1;
    envia(etapa, ordem, null);
  };

  /**
   * Registra a resposta de uma pergunta — e já marca a etapa junto, pra não
   * precisar chamar bumTrack separado.
   *
   *   bumAnswer('pergunta-1-objetivo', 'Perder peso e definir')      // única
   *   bumAnswer('pergunta-4-areas', ['Peitoral', 'Costas'])          // múltipla
   *   bumAnswer('pergunta-3-altura', '175 cm')                       // slider
   *
   * Cada chamada é o conjunto ATUAL de respostas daquela pergunta — mande a
   * seleção inteira, não uma opção de cada vez. Se a pessoa mudar, chame de
   * novo com a nova seleção que o servidor substitui.
   */
  window.bumAnswer = function (pergunta, resposta, ordem) {
    pergunta = String(pergunta == null ? "" : pergunta).trim();
    if (Array.isArray(resposta)) {
      resposta = resposta
        .map(function (r) { return String(r == null ? "" : r).trim(); })
        .filter(Boolean);
      if (!pergunta || resposta.length === 0) return;
    } else {
      resposta = String(resposta == null ? "" : resposta).trim();
      if (!pergunta || !resposta) return;
    }
    if (!enviadas[pergunta]) {
      enviadas[pergunta] = true;
      contador += 1;
    }
    envia(pergunta, ordem, resposta);
  };

  // -------------------------------------------------------------------------
  // Modo declarativo: marcar etapa por atributo, sem escrever JS.
  //
  // Existe porque cada funil novo é feito por uma pessoa diferente, às vezes
  // num construtor de página onde não dá pra colar script por etapa. Com
  // atributo, instrumentar um quiz inteiro é editar HTML.
  // -------------------------------------------------------------------------

  /** Número em atributo (data-bum-ordem), ou undefined pra deixar automático. */
  function ordemDe(el) {
    var n = Number(el.getAttribute("data-bum-ordem"));
    return isFinite(n) && n > 0 ? n : undefined;
  }

  /*
   * Clique delegado no document: pega inclusive elemento criado depois (quiz
   * em React/Vue troca o DOM a cada etapa). `closest` cobre o clique no <span>
   * dentro do botão, que é onde o evento realmente nasce.
   */
  document.addEventListener("click", function (ev) {
    var alvo = ev.target && ev.target.closest ? ev.target : null;
    if (!alvo) return;

    var comEtapa = alvo.closest("[data-bum-etapa]");
    if (comEtapa) {
      window.bumTrack(comEtapa.getAttribute("data-bum-etapa"), ordemDe(comEtapa));
    }

    var comResposta = alvo.closest("[data-bum-resposta]");
    if (comResposta) {
      // a pergunta pode estar no próprio elemento ou no container das opções
      var dono = comResposta.closest("[data-bum-pergunta]");
      var pergunta = comResposta.getAttribute("data-bum-pergunta") ||
                     (dono && dono.getAttribute("data-bum-pergunta"));
      if (pergunta) {
        window.bumAnswer(pergunta, comResposta.getAttribute("data-bum-resposta"),
                         ordemDe(comResposta));
      } else {
        aviso("data-bum-resposta sem data-bum-pergunta por perto — ignorado");
      }
    }
  }, true);

  /*
   * data-bum-ver: marca a etapa quando o bloco APARECE na tela. É o que faz
   * funcionar o quiz de página única, onde as etapas são <div> que vão sendo
   * exibidas — ali não há navegação nem clique pra pendurar o evento.
   */
  if (window.IntersectionObserver) {
    var vistos = new WeakSet();
    var io = new IntersectionObserver(function (entradas) {
      for (var i = 0; i < entradas.length; i++) {
        var e = entradas[i];
        if (!e.isIntersecting || vistos.has(e.target)) continue;
        vistos.add(e.target);
        window.bumTrack(e.target.getAttribute("data-bum-ver"), ordemDe(e.target));
      }
    }, { threshold: 0.35 });

    var observa = function (raiz) {
      var nos = (raiz.querySelectorAll ? raiz.querySelectorAll("[data-bum-ver]") : []);
      for (var i = 0; i < nos.length; i++) io.observe(nos[i]);
      if (raiz.nodeType === 1 && raiz.hasAttribute && raiz.hasAttribute("data-bum-ver")) {
        io.observe(raiz);
      }
    };
    observa(document);

    // etapa que só existe depois que o quiz avança também precisa ser vigiada
    if (window.MutationObserver) {
      new MutationObserver(function (muts) {
        for (var i = 0; i < muts.length; i++) {
          var add = muts[i].addedNodes;
          for (var j = 0; j < add.length; j++) {
            if (add[j].nodeType === 1) observa(add[j]);
          }
        }
      }).observe(document.documentElement, { childList: true, subtree: true });
    }
  }

  // data-etapa no próprio script = registra essa etapa assim que a página abre
  var auto = (script.getAttribute("data-etapa") || "").trim();
  if (auto) window.bumTrack(auto, Number(script.getAttribute("data-ordem")) || undefined);

  /** Para depurar no console: bumInfo() mostra o que o script entendeu. */
  window.bumInfo = function () {
    return { funil: funil, sessao: sid, pagina: pagina(), utms: utm,
             device: dev, etapas_enviadas: Object.keys(enviadas), endpoint: endpoint };
  };
  log("pronto", window.bumInfo());
})();
