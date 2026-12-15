// 모든 페이지 공용: 상단 메뉴, 포트 정보, HTTPS 준비 점검.
// 페이지는 <body data-page="webflux|http2|http3"> 와 <nav class="menu" id="menu"></nav> 를 둔다.
const Lab = (() => {
  // 서버가 알려 주는 포트 정보 (기본 서버, HTTP/2, HTTP/1.1+TLS, HTTP/3, 현황판 방송)
  const info = fetch('/api/proto/info', { cache: 'no-store' }).then(r => r.json());

  // 지금 접속한 주소(IP 또는 이름)는 그대로 두고 프로토콜·포트·경로만 바꾼 주소
  function urlFor(scheme, port, path) {
    const u = new URL(location.href);
    u.protocol = scheme;
    u.port = String(port);
    u.pathname = path;
    u.search = '';
    u.hash = '';
    return u.href;
  }

  // 브라우저가 실제로 쓴 프로토콜 이름을 사람이 읽는 이름으로
  function protoName(p) {
    return { 'http/1.1': 'HTTP/1.1', 'h2': 'HTTP/2', 'h3': 'HTTP/3', 'http/1.0': 'HTTP/1.0' }[p] || p || '알 수 없음';
  }

  // 이 페이지(HTML 문서)를 가져올 때 쓴 프로토콜
  function pageProtocol() {
    const nav = performance.getEntriesByType('navigation')[0];
    return protoName(nav && nav.nextHopProtocol);
  }

  async function renderMenu() {
    const el = document.getElementById('menu');
    if (!el) return;
    const i = await info.catch(() => null);
    const page = document.body.dataset.page;
    const h2 = i && i.h2Port;
    const items = [
      ['webflux', '① WebFlux 기초 (HTTP/1.1)', i && i.mainPort ? urlFor('http:', i.mainPort, '/') : '/'],
      ['http2', '② HTTP/2', h2 ? urlFor('https:', i.h2Port, '/http2.html') : null],
      ['http3', '③ HTTP/3', h2 ? urlFor('https:', i.h2Port, '/http3.html') : null],
    ];
    const why = (i && i.problem) || 'HTTP/2·3 서버가 꺼져 있습니다';
    el.innerHTML = '<span class="brand">WebFlux 스터디</span>'
      + items.map(([key, label, href]) =>
        `<a class="${key === page ? 'on' : ''} ${href ? '' : 'off'}" href="${href || '#'}" title="${href ? '' : why}">${label}</a>`).join('')
      + `<span class="proto">이 페이지가 온 길: <b>${pageProtocol()}</b></span>`;
  }

  // 주소에 요청을 보내 응답이 오는지 (인증서를 아직 수락하지 않았으면 실패함)
  async function reachable(url) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 4000);
    try {
      const res = await fetch(url, { cache: 'no-store', signal: ac.signal });
      return res.ok;
    } catch (e) {
      return false;
    } finally {
      clearTimeout(timer);
      ac.abort();   // 현황판 방송처럼 끝나지 않는 응답은 확인만 하고 끊음
    }
  }

  /**
   * HTTPS 준비 점검: 실험에 쓰는 HTTPS 포트마다 브라우저가 인증서를 받아들였는지 확인한다.
   * 자체 서명 인증서라 처음엔 브라우저가 막는다. 실패한 곳은 링크를 열어 "고급 → 계속"을 누르면 된다.
   */
  async function prepCheck(listEl) {
    const i = await info;
    const targets = [
      [`이 페이지 (HTTP/2, ${i.h2Port})`, urlFor('https:', i.h2Port, '/api/proto/whoami')],
      [`비교용 HTTP/1.1 서버 (${i.h1Port})`, urlFor('https:', i.h1Port, '/api/proto/whoami')],
      [`현황판 방송 (${i.monitorTlsPort})`, urlFor('https:', i.monitorTlsPort, '/stream')],
    ];
    listEl.innerHTML = targets.map(([label]) => `<li><span class="s wait">확인 중</span> ${label}</li>`).join('');
    const results = await Promise.all(targets.map(([, url]) => reachable(url)));
    listEl.innerHTML = targets.map(([label, url], k) => results[k]
      ? `<li><span class="s ok">✔ 준비됨</span> ${label}</li>`
      : `<li><span class="s bad">✖ 막힘</span> ${label} → <a href="${url}" target="_blank">이 링크를 열어</a> 경고 화면에서 <b>고급 → 계속(안전하지 않음)</b>을 누른 뒤, 이 페이지를 새로고침</li>`).join('');
    return results.every(Boolean);
  }

  document.addEventListener('DOMContentLoaded', renderMenu);
  return { info, urlFor, protoName, pageProtocol, prepCheck };
})();
