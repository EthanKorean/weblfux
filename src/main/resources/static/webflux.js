// WebFlux 단계별 페이지의 실험 버튼. 본문 끝에서 불러온다
// 컨트롤러의 값과 같아야 함: flux().take(5), 동시 요청 6개
const FLUX_COUNT = 5;

// /api/ 아래를 호출하고, 성공이 아니면 어떤 요청이 몇 번으로 실패했는지 에러로 던짐
async function get(path) {
  const res = await fetch('/api/' + path, { cache: 'no-store' });
  if (!res.ok) throw new Error(`/api/${path} → HTTP ${res.status}`);
  return res;
}

// 요청한 뒤 결과를 칸에 표시. format은 응답을 글자로 바꾸는 함수
function show(btn, path, outId, format) {
  return Lab.locked(btn, async () => {
    try {
      const res = await get(path);
      $(outId).textContent = await format(res);
    } catch (e) {
      $(outId).textContent = '요청 실패: ' + e.message;
    }
  });
}

/** 요청한 뒤 rows(응답)이 돌려준 줄들을 표에 남긴다 */
function toTable(btn, path, outId, headers, rows) {
  return Lab.locked(btn, async () => {
    try {
      rows(await (await get(path)).json()).forEach(cells => Lab.record($(outId), headers, cells));
    } catch (e) {
      Lab.record($(outId), headers, ['요청 실패', e.message, ...headers.slice(2).map(() => '-')]);
    }
  });
}

const runMono = btn => toTable(btn, 'mono', 'out-mono', ['receivedBy', 'finishedBy', '스레드 변경'],
  r => [[r.receivedBy, r.finishedBy, r.receivedBy === r.finishedBy ? '바뀌지 않음' : '바뀜']]);

const runText = (btn, path, outId) => show(btn, path, outId, res => res.text());

function runFlux(btn) {
  btn.disabled = true;
  const out = $('out-flux');
  const add = (time, data) => Lab.record(out, ['받은 시각', '데이터 · 보낸 스레드'], [time, data]);
  out.textContent = '';
  const source = new EventSource('/api/flux');
  const start = performance.now();
  let received = 0;
  let finished = false;
  // 서버가 5개를 모두 보낸 뒤 done 이벤트를 보냄. 이것을 받아야 정상 종료
  source.addEventListener('done', () => {
    finished = received === FLUX_COUNT;   // done이 와도 다 받았는지 확인
    source.close();
    if (!finished) add('실패', `${received}/${FLUX_COUNT}개만 받음`);
    btn.disabled = false;
  });
  source.onmessage = e => {
    received++;
    add(((performance.now() - start) / 1000).toFixed(1) + '초', e.data);
  };
  // done 없이 error가 오면 비정상. 닫지 않으면 브라우저가 자동으로 다시 연결함
  source.onerror = () => {
    source.close();
    if (!finished) add('실패', `${received}/${FLUX_COUNT}개를 받은 뒤 끊김`);
    btn.disabled = false;
  };
}

// 6개를 동시에 보내고 현황판에 그림
const runMany = (btn, path, outId) => Factory.run(btn, { out: outId, title: `/api/${path} × 6`, url: `/api/${path}`, count: 6 });

/** 실험 0: 서버가 같은 요청 12개를 Spring MVC 또는 WebFlux에 보낸다 */
const TOMCAT = (name, size) => ({ name, size, others: '빈 스레드가 없으면 다른 요청은 기다린다' });
const compare = (btn, server, label, pool) => Factory.run(btn, {
  out: 'out-compare', title: label, count: 12, sender: '이 서버 (WebClient)', url: '/api/compare/' + server, pool,
  note: r => `요청을 받은 스레드 ${r.threads}개 · 그중 멈춰서 기다린 스레드 ${r.blocked}개`,
  record: (out, title, summary, error, r) => Lab.record(out, ['서버', '모두 끝난 시간', '요청을 받은 스레드', '멈춰서 기다린 스레드'],
    error ? [title, '요청 실패', error, '-'] : [title, summary.total.toFixed(1) + '초', r.threads + '개', r.blocked + '개']),
});

// ── 심화 (8~11단계) ─────────────────────────────────────────────

/** 실험 7: 서버가 API를 6번 호출한다. 호출은 서버가 하므로 현황판에서 본다 */
const fanOut = (btn, operator, label) => Factory.run(btn, {
  out: 'out-fan', title: label, count: 6, sender: '이 서버 (WebClient)', url: '/api/advanced/fan-out/' + operator,
  note: r => '결과가 나온 순서: ' + r.order.join(', '),
  record: (out, title, summary, error, body) => Lab.record(out, ['연산자', '모두 끝난 시간', '결과가 나온 순서'],
    error ? [title, '요청 실패', error] : [title, summary.total.toFixed(1) + '초', body.order.join(', ')]),
});

// 실험 8
const pressure = (btn, mode, label) => toTable(btn, 'advanced/backpressure/' + mode, 'out-pressure',
  ['넘친 데이터', '처리한 번호', '그동안 나온 데이터', '걸린 시간', '결과'],
  r => [[label, r.handled.join(', ') || '없음', r.made + '개', (r.elapsedMs / 1000).toFixed(2) + '초', r.error ? '오류 · ' + r.error : '5개 처리']]);

// 실험 9
const retry = (btn, api) => {
  clearOut('out-retry');
  return toTable(btn, 'advanced/retry/' + api, 'out-retry', ['시도', '시작한 시각', '결과'],
    r => [...r.attempts.map(a => [a.n + '번째', (a.startedMs / 1000).toFixed(2) + '초', a.outcome]),
      ['최종 결과', (r.elapsedMs / 1000).toFixed(2) + '초', r.result]]);
};

// 실험 10
const carry = btn => toTable(btn, 'advanced/context', 'out-context', ['값을 넣은 스레드', '값을 읽은 스레드', 'ThreadLocal', 'Context'],
  r => [[r.setThread, r.readThread, r.threadLocal ?? '없음 (null)', r.context]]);
