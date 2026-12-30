package study.mvc;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.EnumMap;
import java.util.Map;

import org.apache.catalina.Context;
import org.apache.catalina.LifecycleException;
import org.apache.catalina.Wrapper;
import org.apache.catalina.connector.Connector;
import org.apache.catalina.startup.Tomcat;
import org.apache.tomcat.util.threads.VirtualThreadExecutor;
import org.springframework.context.SmartLifecycle;
import org.springframework.util.FileSystemUtils;
import org.springframework.web.context.support.AnnotationConfigWebApplicationContext;
import org.springframework.web.servlet.DispatcherServlet;
import org.springframework.web.servlet.config.annotation.EnableWebMvc;

import study.webflux.monitor.MonitorHub;

/**
 * 실험 0의 비교용 서버: Tomcat + Spring MVC. 컨트롤러는 {@link SlowController} 하나다.
 * 같은 컨트롤러를 포트 3개로 연다. 포트마다 요청을 처리하는 스레드만 다르다.
 *
 * <ul>
 *   <li>이 서버 안에서만 부르므로 localhost에만 열고, 포트 번호는 운영체제가 정한다</li>
 *   <li>study.webflux 밖에 둔 이유: 안에 두면 SlowController가 WebFlux 컨트롤러로도 등록된다</li>
 * </ul>
 */
public class MvcServer implements SmartLifecycle {

    /**
     * 요청을 처리하는 스레드. Tomcat의 기본값은 최대 200개인데, 요청 12개로도 차이가 보이게 줄였다
     */
    public enum Threads { FOUR, TWELVE, VIRTUAL }

    @EnableWebMvc
    static class WebConfig {}

    private final MonitorHub hub;
    private final Map<Threads, Connector> connectors = new EnumMap<>(Threads.class);
    private Tomcat tomcat;
    private Path workDir;

    public MvcServer(MonitorHub hub) {
        this.hub = hub;
    }

    public String url(Threads threads) {
        return "http://localhost:" + connectors.get(threads).getLocalPort() + SlowController.PATH;
    }

    @Override
    public void start() {
        try {
            workDir = Files.createTempDirectory("study-mvc");
            tomcat = new Tomcat();
            tomcat.setBaseDir(workDir.toString());
            for (Threads threads : Threads.values()) {
                Connector connector = connector(threads);
                connectors.put(threads, connector);
                tomcat.getService().addConnector(connector);
            }
            Context context = tomcat.addContext("", workDir.toString());
            Wrapper servlet = Tomcat.addServlet(context, "mvc", new DispatcherServlet(springMvc()));
            servlet.setLoadOnStartup(1);
            context.addServletMappingDecoded("/", "mvc");
            tomcat.start();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        } catch (LifecycleException e) {
            throw new IllegalStateException("비교용 Tomcat을 띄우지 못했습니다", e);
        }
    }

    private static Connector connector(Threads threads) {
        Connector connector = new Connector();
        connector.setPort(0);
        connector.setProperty("address", "localhost");
        switch (threads) {
            case FOUR -> maxThreads(connector, 4);
            case TWELVE -> maxThreads(connector, 12);
            // Spring Boot에서 spring.threads.virtual.enabled=true로 켰을 때와 같은 설정
            case VIRTUAL -> connector.getProtocolHandler().setExecutor(
                    new VirtualThreadExecutor("tomcat-handler-"));
        }
        return connector;
    }

    private static void maxThreads(Connector connector, int count) {
        connector.setProperty("maxThreads", String.valueOf(count));
        connector.setProperty("minSpareThreads", String.valueOf(count));
    }

    private AnnotationConfigWebApplicationContext springMvc() {
        AnnotationConfigWebApplicationContext context = new AnnotationConfigWebApplicationContext();
        context.register(WebConfig.class, SlowController.class);
        context.addBeanFactoryPostProcessor(
                factory -> factory.registerSingleton("monitorHub", hub));
        return context;
    }

    @Override
    public void stop() {
        try {
            tomcat.stop();
            tomcat.destroy();
            FileSystemUtils.deleteRecursively(workDir);
        } catch (LifecycleException | IOException e) {
            throw new IllegalStateException("비교용 Tomcat을 끄지 못했습니다", e);
        } finally {
            tomcat = null;
        }
    }

    @Override
    public boolean isRunning() {
        return tomcat != null;
    }
}
