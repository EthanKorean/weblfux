package study.webflux.server;

import java.io.InputStream;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.TimeUnit;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.SmartLifecycle;
import org.springframework.http.server.reactive.HttpHandler;
import org.springframework.http.server.reactive.ReactorHttpHandlerAdapter;
import org.springframework.stereotype.Component;

import com.fasterxml.jackson.databind.ObjectMapper;

import reactor.core.publisher.Flux;
import reactor.netty.DisposableServer;
import reactor.netty.http.Http11SslContextSpec;
import reactor.netty.http.Http2SslContextSpec;
import reactor.netty.http.Http3SslContextSpec;
import reactor.netty.http.HttpProtocol;
import reactor.netty.http.server.HttpServer;
import reactor.netty.resources.LoopResources;
import study.webflux.monitor.MonitorHub;

/**
 * HTTP/2·HTTP/3 실험용 서버를 기본 서버(server.port, HTTP/1.1) 옆에 추가로 띄웁니다.
 * 컨트롤러는 같은 것(HttpHandler)을 쓰고, 이벤트 루프 스레드(2개)도 기본 서버와 함께 씁니다.
 *
 * <ul>
 *   <li>h2-port (TCP): HTTPS, HTTP/2 우선 (ALPN으로 협상, 안 되면 HTTP/1.1)</li>
 *   <li>h1-port (TCP): HTTPS, HTTP/1.1 전용 (비교용)</li>
 *   <li>h2-port (UDP): HTTP/3 (QUIC). h2 응답의 Alt-Svc 헤더로 브라우저에 알림</li>
 *   <li>monitor-port / monitor-tls-port: 요청 현황판 방송(SSE). 실험용 이벤트 루프와 따로, 전용
 *   스레드 1개로 돈다</li>
 * </ul>
 *
 * 브라우저는 암호화 없이는 HTTP/2·3를 쓰지 않으므로 인증서가 필요합니다.
 * 시작할 때 인증서가 없으면 scripts/make-cert.sh로 만들고, 만료·IP 불일치는 경고로 알려 줍니다.
 */
@Component
public class ProtocolServers implements SmartLifecycle {

    private static final Logger log = LoggerFactory.getLogger(ProtocolServers.class);

    private final HttpHandler httpHandler;
    private final boolean enabled;
    private final Path certDir;
    private final int h2PortSetting;
    private final int h1PortSetting;
    private final int monitorPortSetting;
    private final int monitorTlsPortSetting;
    private final MonitorHub hub;
    private final ObjectMapper objectMapper;

    // 현황판 방송 전용 스레드 1개. 실험이 이벤트 루프(reactor-http-*)를 멈춰도 방송은 계속 나간다
    private final LoopResources monitorLoop = LoopResources.create("monitor", 1, true);

    private DisposableServer monitor;
    private DisposableServer monitorTls;
    private DisposableServer h2;
    private DisposableServer h1;
    private volatile DisposableServer h3;   // h2 핸들러가 Alt-Svc를 붙일 때 읽음
    private volatile String problem;   // 화면에 보여 줄 문제 (없으면 null)
    private volatile boolean running;

    public ProtocolServers(HttpHandler httpHandler,
                           @Value("${study.tls.enabled:true}") boolean enabled,
                           @Value("${study.tls.cert-dir:certs}") String certDir,
                           @Value("${study.tls.h2-port:8002}") int h2Port,
                           @Value("${study.tls.h1-port:8003}") int h1Port,
                           @Value("${study.monitor.port:8001}") int monitorPort,
                           @Value("${study.monitor.tls-port:8004}") int monitorTlsPort,
                           MonitorHub hub, ObjectMapper objectMapper) {
        this.httpHandler = httpHandler;
        this.enabled = enabled;
        this.certDir = Path.of(certDir).toAbsolutePath();
        this.h2PortSetting = h2Port;
        this.h1PortSetting = h1Port;
        this.monitorPortSetting = monitorPort;
        this.monitorTlsPortSetting = monitorTlsPort;
        this.hub = hub;
        this.objectMapper = objectMapper;
    }

    @Override
    public void start() {
        running = true;
        try {
            monitor = monitorServer(monitorPortSetting).bindNow();
        } catch (Exception e) {
            log.warn("현황판 방송 서버(포트 {})를 띄우지 못했습니다: {}",
                    monitorPortSetting, e.getMessage());
        }
        if (!enabled) {
            problem = "study.tls.enabled=false 라서 HTTP/2·3 서버를 띄우지 않았습니다";
            return;
        }
        Path cert = certDir.resolve("server.crt");
        Path key = certDir.resolve("server.key");
        if (!ensureCertificate(cert, key)) {
            return;
        }
        checkCertificate(cert);

        ReactorHttpHandlerAdapter adapter = new ReactorHttpHandlerAdapter(httpHandler);
        try {
            h2 = HttpServer.create()
                    .port(h2PortSetting)
                    .protocol(HttpProtocol.H2, HttpProtocol.HTTP11)
                    .secure(spec -> spec.sslContext(
                        Http2SslContextSpec.forServer(cert.toFile(), key.toFile())))
                    .handle((req, res) -> {
                        // "같은 포트의 UDP에서 HTTP/3도 됩니다"라고 브라우저에 알려 주는 헤더
                        if (h3 != null) {
                            res.header("alt-svc", "h3=\":" + h3.port() + "\"; ma=3600");
                        }
                        return adapter.apply(req, res);
                    })
                    .bindNow();
            h1 = HttpServer.create()
                    .port(h1PortSetting)
                    .protocol(HttpProtocol.HTTP11)
                    .secure(spec -> spec.sslContext(
                        Http11SslContextSpec.forServer(cert.toFile(), key.toFile())))
                    .handle((req, res) -> {
                        // 다른 포트(8002) 화면에서도 브라우저가 이
                        // 요청의 프로토콜을 볼 수 있게 허용
                        res.header("timing-allow-origin", "*");
                        return adapter.apply(req, res);
                    })
                    .bindNow();
        } catch (Exception e) {
            problem = "HTTPS 서버를 띄우지 못했습니다 (포트 " + h2PortSetting + "/" + h1PortSetting
                    + " 사용 중?): " + e.getMessage();
            log.warn(problem);
            stopServers();
            return;
        }

        // 현황판 방송(HTTPS 화면용)은 보조 기능: 실패해도 경고만 하고 HTTP/2·3는 계속 띄운다
        try {
            monitorTls = monitorServer(monitorTlsPortSetting)
                    .secure(spec -> spec.sslContext(
                        Http11SslContextSpec.forServer(cert.toFile(), key.toFile())))
                    .bindNow();
        } catch (Exception e) {
            log.warn("현황판 방송 서버(HTTPS, 포트 {})를 띄우지 못했습니다. "
                    + "실험은 되지만 HTTPS 화면의 현황판이 멈춰 있습니다: {}",
                    monitorTlsPortSetting, e.getMessage());
        }

        try {
            // HTTP/3는 TCP가 아니라 UDP 위의 QUIC. h2와 같은 번호를 UDP로 연다
            h3 = HttpServer.create()
                    .port(h2.port())
                    .protocol(HttpProtocol.HTTP3)
                    .secure(spec -> spec.sslContext(
                        Http3SslContextSpec.forServer(key.toFile(), null, cert.toFile())))
                    .http3Settings(s -> s.idleTimeout(Duration.ofSeconds(30))
                            .maxData(10_000_000)
                            .maxStreamDataBidirectionalLocal(1_000_000)
                            .maxStreamDataBidirectionalRemote(1_000_000)
                            .maxStreamsBidirectional(100))
                    .handle(adapter)
                    .bindNow();
        } catch (Throwable e) {   // 네이티브 QUIC 라이브러리가 없는 OS면 LinkageError가 날 수 있음
            problem = "HTTP/3 서버를 띄우지 못했습니다: " + e;
            log.warn(problem);
        }

        log.info("HTTP/2 실험: https://<이 서버 주소>:{}/http2.html  "
                + "(HTTP/1.1+TLS 비교용 {}, HTTP/3 UDP {})",
                h2.port(), h1.port(), h3 != null ? h3.port() : "꺼짐");
    }

    /**
     * 현황판 방송: GET /stream 으로 MonitorHub의 사건을 SSE로 흘려보낸다.
     * 스프링 컨트롤러가 아니라 Reactor Netty로 직접 만든 아주
     * 작은 서버라서, 실험용 스레드를 전혀 쓰지 않는다.
     */
    private HttpServer monitorServer(int port) {
        return HttpServer.create()
                .port(port)
                .runOn(monitorLoop)
                .route(routes -> routes.get("/stream", (req, res) -> res
                        .header("content-type", "text/event-stream")
                        .header("cache-control", "no-cache")
                        // 다른 포트의 실험 화면에서 듣기 때문
                        .header("access-control-allow-origin", "*")
                        .sendString(Flux.merge(
                                Flux.just(": connected\n\n"),
                                hub.events().map(e -> "data: " + toJson(e) + "\n\n"),
                                Flux.interval(Duration.ofSeconds(15)).map(i -> ": ping\n\n")))));
    }

    private String toJson(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (Exception e) {
            return "{}";
        }
    }

    /** 인증서가 없으면 scripts/make-cert.sh로 만든다. 끝내 없으면 false */
    private boolean ensureCertificate(Path cert, Path key) {
        if (Files.isRegularFile(cert) && Files.isRegularFile(key)) {
            return true;
        }
        Path script = Path.of("scripts", "make-cert.sh").toAbsolutePath();
        log.info("인증서가 없어 새로 만듭니다: {} → {}", script, certDir);
        Path output = null;
        try {
            // 출력은 파일로 받는다. 파이프로 읽으면 스크립트가 멈췄을 때 읽기도 같이 멈춰서 아래
            // 60초 제한이 소용없어진다
            output = Files.createTempFile("make-cert", ".log");
            Process p = new ProcessBuilder("bash", script.toString(), certDir.toString())
                    .redirectErrorStream(true)
                    .redirectOutput(output.toFile())
                    .start();
            // 입력을 닫아 둔다: openssl이 무언가를 물어봐도 기다리지 않고 끝나게
            p.getOutputStream().close();
            if (!p.waitFor(60, TimeUnit.SECONDS)) {
                // bash가 띄운 openssl까지 같이 종료
                p.descendants().forEach(ProcessHandle::destroyForcibly);
                p.destroyForcibly();
                log.warn("make-cert.sh가 60초 안에 끝나지 않아 중단했습니다");
                // 반쯤 만들어진 파일은 지워서 다음 실행 때 다시 만들게
                Files.deleteIfExists(cert);
                Files.deleteIfExists(key);
            }
            Files.readAllLines(output).forEach(line -> log.info("[make-cert] {}", line));
        } catch (Exception e) {
            log.warn("make-cert.sh 실행 실패: {}", e.toString());
        } finally {
            if (output != null) {
                try { Files.deleteIfExists(output); } catch (Exception ignored) { }
            }
        }
        if (Files.isRegularFile(cert) && Files.isRegularFile(key)) {
            return true;
        }
        problem = "인증서가 없습니다. "
                    + "터미널에서 scripts/make-cert.sh 를 실행한 뒤 "
                    + "서버를 다시 켜세요 (openssl 필요)";
        log.warn(problem);
        return false;
    }

    /** 만료 여부, 이 PC의 IP가 인증서에 들어 있는지 확인 (다른 PC에서 pull 받았을 때 대비) */
    private void checkCertificate(Path cert) {
        try (InputStream in = Files.newInputStream(cert)) {
            X509Certificate x509 = (X509Certificate) CertificateFactory
                    .getInstance("X.509").generateCertificate(in);
            try {
                x509.checkValidity();
            } catch (Exception e) {
                log.warn("인증서가 만료됐습니다({}). "
                        + "certs/ 폴더를 지우고 서버를 다시 켜면 새로 만듭니다",
                        x509.getNotAfter());
            }
            Set<String> inCert = new HashSet<>();
            Collection<List<?>> sans = x509.getSubjectAlternativeNames();
            if (sans != null) {
                for (List<?> san : sans) {
                    if (Integer.valueOf(7).equals(san.get(0))) {   // 7 = IP 주소
                        inCert.add(InetAddress.getByName(san.get(1).toString()).getHostAddress());
                    }
                }
            }
            List<String> missing = new ArrayList<>();
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback()) continue;
                for (InetAddress addr : Collections.list(ni.getInetAddresses())) {
                    if (addr.isLinkLocalAddress()) continue;
                    String ip = addr.getHostAddress().replaceAll("%.*", "");
                    if (!inCert.contains(InetAddress.getByName(ip).getHostAddress())) {
                        missing.add(ip);
                    }
                }
            }
            if (!missing.isEmpty()) {
                log.warn("인증서에 이 PC의 IP {}가 없습니다(다른 PC에서 만든 인증서?). "
                        + "그 주소로 접속하면 경고가 하나 더 뜹니다. "
                        + "certs/ 폴더를 지우고 서버를 다시 켜면 새로 만듭니다", missing);
            }
        } catch (Exception e) {
            log.warn("인증서를 읽지 못했습니다: {}", e.toString());
        }
    }

    @Override
    public void stop() {
        stopServers();
        if (monitor != null) monitor.disposeNow();
        monitor = null;
        monitorLoop.dispose();
        running = false;
    }

    private void stopServers() {
        for (DisposableServer s : new DisposableServer[] {h3, h1, h2, monitorTls}) {
            if (s != null) s.disposeNow();
        }
        h2 = h1 = h3 = monitorTls = null;
    }

    /**
     * 기본 웹 서버보다 먼저 시작한다. 그래야 화면이 열렸을 때 HTTP/2·3 포트 정보가 이미 준비돼
     * 있다.
     * (스프링 부트의 웹 서버 시작 단계는 DEFAULT_PHASE - 1024)
     */
    @Override
    public int getPhase() {
        return SmartLifecycle.DEFAULT_PHASE - 2048;
    }

    @Override
    public boolean isRunning() {
        return running;
    }

    /** 실제로 열린 포트 (안 열렸으면 0). 포트를 0으로 주면 남는 포트가 잡히므로 테스트에서 씀 */
    public int h2Port() { return h2 != null ? h2.port() : 0; }
    public int h1Port() { return h1 != null ? h1.port() : 0; }
    public int h3Port() { return h3 != null ? h3.port() : 0; }
    public int monitorPort() { return monitor != null ? monitor.port() : 0; }
    public int monitorTlsPort() { return monitorTls != null ? monitorTls.port() : 0; }
    public String problem() { return problem; }
}
