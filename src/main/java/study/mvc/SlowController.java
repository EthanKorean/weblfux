package study.mvc;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import jakarta.servlet.http.HttpServletRequest;
import study.webflux.lab.LabController.Result;
import study.webflux.monitor.MonitorHub;

/** Spring MVC 컨트롤러. 요청을 맡은 스레드가 응답을 만들 때까지 1초 동안 멈춰서 기다린다 */
@RestController
public class SlowController {

    static final String PATH = "/api/slow";

    private final MonitorHub hub;   // 요청 현황판 방송용 (hub.emit(...) 줄은 무시하고 읽어도 됨)

    public SlowController(MonitorHub hub) {
        this.hub = hub;
    }

    @GetMapping(PATH)
    public Result slow(@RequestParam(name = "run", defaultValue = "") String run,
                       @RequestParam(name = "n", defaultValue = "0") int n,
                       HttpServletRequest request) throws InterruptedException {
        MonitorHub.Tag tag = new MonitorHub.Tag(
                run, n, request.getProtocol(), request.getRemotePort(), PATH);
        String received = Thread.currentThread().getName();
        hub.emit(tag, "received");
        hub.emit(tag, "blocking");
        Thread.sleep(1000);
        hub.emit(tag, "blocking-done");
        Result result = new Result(received, Thread.currentThread().getName());
        hub.emit(tag, "done");
        return result;
    }
}
