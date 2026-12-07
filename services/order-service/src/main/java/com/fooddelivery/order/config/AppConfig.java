package com.fooddelivery.order.config;

import org.springframework.amqp.core.Binding;
import org.springframework.amqp.core.BindingBuilder;
import org.springframework.amqp.core.Queue;
import org.springframework.amqp.core.TopicExchange;
import org.springframework.amqp.rabbit.connection.ConnectionFactory;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.amqp.support.converter.Jackson2JsonMessageConverter;
import org.springframework.amqp.support.converter.MessageConverter;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.web.client.RestClient;

import java.net.http.HttpClient;
import java.time.Duration;

@Configuration
public class AppConfig {

    public static final String EXCHANGE_NAME = "food.events";
    public static final String ROUTING_ORDER_PAID = "order.paid";
    public static final String ROUTING_ORDER_PREPARING = "order.preparing";
    public static final String ROUTING_ORDER_OUT_FOR_DELIVERY = "order.out_for_delivery";
    public static final String ROUTING_ORDER_DELIVERED = "order.delivered";

    public static final String QUEUE_ORDER_PREPARING = "order.order.preparing.queue";
    public static final String QUEUE_ORDER_OUT_FOR_DELIVERY = "order.order.out_for_delivery.queue";
    public static final String QUEUE_ORDER_DELIVERED = "order.order.delivered.queue";

    @Bean
    public TopicExchange foodEventsExchange() {
        return new TopicExchange(EXCHANGE_NAME, true, false);
    }

    @Bean
    public Queue orderPreparingQueue() {
        return new Queue(QUEUE_ORDER_PREPARING, true);
    }

    @Bean
    public Queue orderOutForDeliveryQueue() {
        return new Queue(QUEUE_ORDER_OUT_FOR_DELIVERY, true);
    }

    @Bean
    public Queue orderDeliveredQueue() {
        return new Queue(QUEUE_ORDER_DELIVERED, true);
    }

    @Bean
    public Binding orderPreparingBinding(Queue orderPreparingQueue, TopicExchange foodEventsExchange) {
        return BindingBuilder.bind(orderPreparingQueue).to(foodEventsExchange).with(ROUTING_ORDER_PREPARING);
    }

    @Bean
    public Binding orderOutForDeliveryBinding(Queue orderOutForDeliveryQueue, TopicExchange foodEventsExchange) {
        return BindingBuilder.bind(orderOutForDeliveryQueue).to(foodEventsExchange).with(ROUTING_ORDER_OUT_FOR_DELIVERY);
    }

    @Bean
    public Binding orderDeliveredBinding(Queue orderDeliveredQueue, TopicExchange foodEventsExchange) {
        return BindingBuilder.bind(orderDeliveredQueue).to(foodEventsExchange).with(ROUTING_ORDER_DELIVERED);
    }

    @Bean
    public MessageConverter jacksonMessageConverter() {
        return new Jackson2JsonMessageConverter();
    }

    @Bean
    public RabbitTemplate rabbitTemplate(ConnectionFactory connectionFactory, MessageConverter jacksonMessageConverter) {
        RabbitTemplate template = new RabbitTemplate(connectionFactory);
        template.setMessageConverter(jacksonMessageConverter);
        return template;
    }

    @Bean
    public RestClient restClient() {
        HttpClient httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(3))
                .build();
        JdkClientHttpRequestFactory requestFactory = new JdkClientHttpRequestFactory(httpClient);
        requestFactory.setReadTimeout(Duration.ofSeconds(5));
        return RestClient.builder()
                .requestFactory(requestFactory)
                .build();
    }
}
