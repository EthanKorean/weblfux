package study.webflux;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.web.embedded.netty.NettyReactiveWebServerFactory;
import org.springframework.boot.web.reactive.server.ReactiveWebServerFactory;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.http.client.ReactorResourceFactory;

import study.mvc.MvcServer;

@SpringBootApplication
@Import(MvcServer.class)
public class StudyApplication {

    static {
        // 실험이 잘 보이도록 이벤트 루프 스레드를 2개로 제한 (서버 시작 전에 설정해야 적용됨)
        // 앱 실행(run.command, IDE)용. 테스트는 ThreadIntegrationTest가 자기 static 블록에서 같은 값을 설정함
        System.setProperty("reactor.netty.ioWorkerCount", "2");
    }

    /** 비교용 Tomcat이 함께 있으면 Spring Boot가 Tomcat을 고르므로, 웹 서버를 Netty로 정해 둔다 */
    @Bean
    ReactiveWebServerFactory webServerFactory(ReactorResourceFactory resources) {
        NettyReactiveWebServerFactory factory = new NettyReactiveWebServerFactory();
        factory.setResourceFactory(resources);
        return factory;
    }

    public static void main(String[] args) {
        SpringApplication.run(StudyApplication.class, args);
    }
}
