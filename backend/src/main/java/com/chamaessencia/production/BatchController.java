package com.chamaessencia.production;

import java.util.List;

import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import com.chamaessencia.production.BatchDtos.BatchRequest;
import com.chamaessencia.production.BatchDtos.BatchView;
import com.chamaessencia.production.BatchDtos.FinishPreview;
import com.chamaessencia.production.BatchDtos.FinishRequest;

import jakarta.validation.Valid;

@RestController
@RequestMapping("/api/batches")
public class BatchController {

    private final BatchService service;
    private final ProductionFlowService flow;

    public BatchController(BatchService service, ProductionFlowService flow) {
        this.service = service;
        this.flow = flow;
    }

    @GetMapping
    public List<BatchView> list() {
        return service.list();
    }

    @GetMapping("/{id}")
    public BatchView get(@PathVariable String id) {
        return service.get(id);
    }

    /** Simula custo e preço sem consumir o estoque. */
    @PostMapping("/preview")
    public BatchView preview(@Valid @RequestBody BatchRequest req, @RequestParam(required = false) String batchId) {
        return service.preview(req, batchId == null || batchId.isBlank() ? null : batchId);
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public BatchView create(@Valid @RequestBody BatchRequest req) {
        return service.create(req);
    }

    @PutMapping("/{id}")
    public BatchView update(@PathVariable String id, @Valid @RequestBody BatchRequest req) {
        return service.update(id, req);
    }

    /** Mostra quais pedidos perdem velas se o pacote for concluído com essa quantidade de velas boas. */
    @GetMapping("/{id}/finish-preview")
    public FinishPreview finishPreview(@PathVariable String id, @RequestParam int goodQuantity) {
        return flow.preview(id, goodQuantity);
    }

    /** Conclui o pacote (Pronto ou Perda total). É definitivo. */
    @PostMapping("/{id}/finish")
    public BatchView finish(@PathVariable String id, @Valid @RequestBody FinishRequest req) {
        return flow.finish(id, req);
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(@PathVariable String id) {
        service.delete(id);
    }
}
