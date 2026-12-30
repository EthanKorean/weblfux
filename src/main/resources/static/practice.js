// ④ 실전 페이지의 실험 버튼. 본문 끝에서 불러온다
const API = '/api/practice';

// 실험 1
const transaction = (btn, mode, label) => Lab.toTable(btn, `${API}/transaction/${mode}`, 'out-tx',
  ['방법', '오류', 'DB에 남은 주문', '결과'],
  r => [[label, r.error, r.left + '개', r.left ? '실패한 주문이 남음' : '주문이 취소됨']],
  { method: 'POST' });

// 실험 2: 요청은 서버가 보내므로 현황판에서 본다
const pool = (btn, name, label) => Factory.run(btn, {
  out: 'out-pool',
  title: label,
  count: 12,
  sender: '이 서버 (WebClient)',
  url: `${API}/pool/${name}`,
  note: r => `성공 ${r.succeeded}개, 실패 ${r.failed}개` + (r.error ? ` (${r.error})` : ''),
  record: (out, title, summary, error, r) => Lab.record(out,
    ['연결 풀', '모두 끝난 시간', '성공', '실패', '예외'],
    error
      ? [title, '요청 실패', '-', '-', error]
      : [title, summary.total.toFixed(1) + '초',
        r.succeeded + '개', r.failed + '개', r.error || '-']),
});

// 실험 3
const outbound = (btn, kind, label) => Lab.toTable(btn, `${API}/outbound/${kind}`, 'out-outbound',
  ['상황', '발생한 예외', '사용자에게 보여 줄 결과', '걸린 시간'],
  r => [[label, r.exception, r.handled, (r.elapsedMs / 1000).toFixed(2) + '초']]);

// 실험 4: 오류 응답도 결과이므로 상태 코드와 본문을 그대로 표에 남긴다
const send = (btn, label, path, init) => Lab.locked(btn, async () => {
  const add = (status, body) => Lab.record($('out-order'),
    ['요청', '상태 코드', '응답 본문'], [label, status, body]);
  try {
    const res = await fetch(path, { cache: 'no-store', ...init });
    add(res.status, await res.text());
  } catch (e) {
    add('요청 실패', e.message);
  }
});
const order = (btn, label, body) => send(btn, label, '/api/orders', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: typeof body === 'string' ? body : JSON.stringify(body),   // 잘못된 JSON은 글자로 받는다
});
const findOrder = (btn, label, id) => send(btn, label, '/api/orders/' + id);

// 실험 5: 오류 로그를 그대로 보여 주고, checkpoint가 남긴 줄을 강조한다
const trace = (btn, mode, label) => Lab.locked(btn, async () => {
  const out = $('out-trace');
  try {
    const lines = await (await Lab.request(`${API}/trace/${mode}`)).json();
    out.appendChild(document.createElement('h3')).textContent = label;
    const box = out.appendChild(document.createElement('pre'));
    box.className = 'trace';
    lines.forEach(line => {
      const row = box.appendChild(document.createElement('span'));
      if (/checkpoint|observed at/.test(line)) row.className = 'hit';
      row.textContent = line + '\n';
    });
  } catch (e) {
    out.appendChild(document.createElement('p')).textContent = `${label} 요청 실패: ${e.message}`;
  }
});

// 실험 6
const blockedThread = btn => Factory.run(btn, {
  out: 'out-loops',
  title: '이벤트 루프를 1초 멈추는 요청',
  count: 1,
  sender: '이 서버 (WebClient)',
  url: `${API}/blocked-thread`,
  note: () => '멈춘 동안 확인한 이벤트 루프의 상태는 아래 표에 있음',
  record: (out, title, summary, error, r) => {
    const add = cells => Lab.record(out, ['이벤트 루프', '상태', '실행 중인 우리 코드'], cells);
    if (error) return add(['요청 실패', error, '-']);
    r.loops.forEach(l => add([l.thread, l.state, l.where || '없음 (새 요청을 기다림)']));
  },
});

// 실험 7
const load = (btn, kind, users, label) => Lab.toTable(btn, `${API}/load/${kind}?users=${users}`,
  'out-load', ['코드', '사용자', '처리량', 'p50', 'p99', '실패'],
  r => [[label, r.users + '명', `1초에 ${r.perSecond.toLocaleString()}개`,
    r.p50 + 'ms', r.p99 + 'ms', r.failed + '개']]);

// 실험 8
const METRICS = {
  'http.server.requests': m => [
    `요청 ${m.COUNT.toLocaleString()}개`,
    `평균 ${Math.round(m.TOTAL_TIME / m.COUNT * 1000)}ms`,
    `최근 최대 ${Math.round(m.MAX * 1000)}ms`,
  ].join(' · '),
  'r2dbc.pool.pending': m => m.VALUE + '개',
  'jvm.memory.used': m => Math.round(m.VALUE / 1024 / 1024) + 'MB',
};
const metrics = btn => Lab.locked(btn, async () => {
  const read = async ([name, text]) => {
    try {
      const { measurements } = await (await Lab.request('/actuator/metrics/' + name)).json();
      return [name, text(Object.fromEntries(measurements.map(m => [m.statistic, m.value])))];
    } catch (e) {
      return [name, '읽지 못함: ' + e.message];
    }
  };
  const rows = await Promise.all(Object.entries(METRICS).map(read));
  rows.forEach(cells => Lab.record($('out-metrics'), ['지표', '값'], cells));
});

// 실험 9
const logging = btn => Lab.toTable(btn, `${API}/log`, 'out-log',
  ['로그', '스레드', 'MDC에만 넣은 값', 'Context에 넣은 요청 번호'],
  lines => lines.map(l => [
    l.step, l.thread, l.plain || '없음', l.propagated || '없음']));
