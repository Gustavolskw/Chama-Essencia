package com.chamaessencia.order;

import java.util.List;

import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import com.chamaessencia.order.OrderDtos.CancelRequest;
import com.chamaessencia.order.OrderDtos.DeliveryRequest;
import com.chamaessencia.order.OrderDtos.OrderRequest;
import com.chamaessencia.order.OrderDtos.OrderView;
import com.chamaessencia.order.OrderDtos.ProduceRequest;
import com.chamaessencia.order.OrderDtos.ProduceResponse;
import com.chamaessencia.order.OrderDtos.ReverseRequest;
import com.chamaessencia.order.OrderDtos.SellRequest;
import com.chamaessencia.order.OrderDtos.StatusRequest;

import jakarta.validation.Valid;

/** Não há exclusão de pedidos: eles são cancelados, para o histórico ficar completo. */
@RestController
@RequestMapping("/api/orders")
public class OrderController {

    private final OrderService service;

    public OrderController(OrderService service) {
        this.service = service;
    }

    @GetMapping
    public List<OrderView> list() {
        return service.list();
    }

    @GetMapping("/{id}")
    public OrderView get(@PathVariable String id) {
        return service.get(id);
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public OrderView create(@Valid @RequestBody OrderRequest req) {
        return service.create(req);
    }

    @PutMapping("/{id}")
    public OrderView update(@PathVariable String id, @Valid @RequestBody OrderRequest req) {
        return service.update(id, req);
    }

    @PostMapping("/{id}/status")
    public OrderView status(@PathVariable String id, @Valid @RequestBody StatusRequest req) {
        return service.changeStatus(id, req);
    }

    @PostMapping("/{id}/cancel")
    public OrderView cancel(@PathVariable String id, @Valid @RequestBody CancelRequest req) {
        return service.cancel(id, req);
    }

    @PostMapping("/{id}/sell")
    public OrderView sell(@PathVariable String id, @Valid @RequestBody SellRequest req) {
        return service.sell(id, req);
    }

    @PostMapping("/{id}/reverse")
    public OrderView reverse(@PathVariable String id, @Valid @RequestBody ReverseRequest req) {
        return service.reverse(id, req);
    }

    @PutMapping("/{id}/delivery")
    public OrderView delivery(@PathVariable String id, @Valid @RequestBody DeliveryRequest req) {
        return service.setDeliveredDate(id, req);
    }

    @PostMapping("/{id}/produce")
    @ResponseStatus(HttpStatus.CREATED)
    public ProduceResponse produce(@PathVariable String id, @Valid @RequestBody ProduceRequest req) {
        return service.produce(id, req);
    }
}
