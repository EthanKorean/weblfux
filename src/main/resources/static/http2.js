// HTTP/2 1~4단계 페이지의 실험 버튼. 본문 끝에서 불러온다
// 'h1' → 8003 (HTTPS, HTTP/1.1 전용), 'h2' → 이 페이지의 서버 (HTTPS, HTTP/2)
async function apiUrl(which, path) {
  const info = await Lab.info;
  const full = '/api/' + path;
  return which === 'h1'
    ? Lab.urlFor('https:', info.h1Port, full)
    : Lab.urlFor(location.protocol, location.port, full);
}

const NAME = { h1: 'HTTP/1.1', h2: 'HTTP/2' };

const WHO = [
  '서버 포트',
  '브라우저가 쓴 버전',
  '서버가 받은 버전',
  '클라이언트 포트',
  '이벤트 루프',
];

function whoami(btn, which) {
  const out = $('out-who');
  return Lab.locked(btn, async () => {
    try {
      const url = await apiUrl(which, 'proto/whoami');
      const res = await fetch(url, { cache: 'no-store' });
      const r = await res.json();
      Lab.record(out, WHO, [
        new URL(url).port,
        Lab.usedProtocol(url),
        r.protocol,
        r.clientPort,
        r.receivedBy,
      ]);
    } catch (e) {
      Lab.record(out, WHO, [
        NAME[which],
        '요청 실패',
        e.message,
        '준비 점검에서 인증서 수락 여부 확인',
        '-',
      ]);
    }
  });
}

/** which 프로토콜로 /api/ 아래의 path를 count개 동시에 보내고 현황판에 그린다 */
const compare = (btn, which, path, count) =>
  Factory.run(btn, {
    out: btn.closest('section').querySelector('div[id^="out-"]').id,
    title: `${NAME[which]} · ${path.replace('proto/', '')} × ${count}`,
    url: apiUrl(which, path),
    count,
  });

/** HTTP/2 연결 하나로 count개를 동시에 보내고, 몇 초대에 몇 개가 끝났는지 센다 (심화 실험 5) */
function streams(btn, count) {
  const headers = [
    '요청 수',
    '모두 끝난 시간',
    '1.5초 안에 끝난 요청',
    '그 뒤에 끝난 요청',
    '연결',
  ];
  return Lab.locked(btn, async () => {
    try {
      const url = await apiUrl('h2', 'proto/delay');
      const batch = Math.random().toString(36).slice(2, 8); // 네트워크 바가 실행마다 따로 묶게 한다
      const start = performance.now();
      const seconds = () => (performance.now() - start) / 1000;
      const list = await Promise.all(
        Array.from({ length: count }, async (_, k) => {
          const res = await fetch(`${url}?batch=${batch}&k=${k + 1}`, { cache: 'no-store' });
          if (!res.ok) throw new Error('HTTP ' + res.status);
          const seen = await res.json();
          return { at: seconds(), port: seen.clientPort };
        }),
      );
      const fast = list.filter(x => x.at < 1.5).length;
      Lab.record($('out-5'), headers, [
        count + '개',
        seconds().toFixed(1) + '초',
        fast + '개',
        count - fast + '개',
        new Set(list.map(x => x.port)).size + '개',
      ]);
    } catch (e) {
      Lab.record($('out-5'), headers, [count + '개', '요청 실패', e.message, '-', '-']);
    }
  });
}
