import asyncio
import json
import logging
import os
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Any, Dict, List

import aio_pika
import redis.asyncio as aioredis
from fastapi import FastAPI

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("notification-service")

RABBITMQ_URL = os.getenv("RABBITMQ_URL", "amqp://guest:guest@rabbitmq:5672/")
REDIS_URL = os.getenv("REDIS_URL", "redis://redis:6379")
EXCHANGE_NAME = "food.events"

redis_client: aioredis.Redis | None = None
consumer_task: asyncio.Task | None = None


async def dispatch_notification(routing_key: str, event: Dict[str, Any]) -> None:
    order_id = str(event.get("orderId", "unknown"))
    user_id = str(event.get("userId", "unknown"))
    user_email = str(event.get("userEmail", ""))

    if routing_key == "order.paid":
        subject = f"Order {order_id} Confirmed"
        message = (
            f"Payment of ${event.get('totalAmount', '')} received for order {order_id} "
            f"at {event.get('restaurantName', 'restaurant')}. Kitchen prep starting now."
        )
        channels = ["EMAIL", "SMS", "PUSH"]
    elif routing_key == "order.ready":
        subject = f"Order {order_id} Ready for Pickup"
        message = f"Your order {order_id} is ready and awaiting driver pickup."
        channels = ["PUSH"]
    elif routing_key == "order.delivered":
        subject = f"Order {order_id} Delivered"
        message = (
            f"Your order {order_id} was delivered by {event.get('driverName', 'your driver')}. "
            "Enjoy your meal!"
        )
        channels = ["EMAIL", "SMS", "PUSH"]
    else:
        subject = f"Order {order_id} Update ({routing_key})"
        message = f"Event {event.get('eventType', routing_key)} received."
        channels = ["PUSH"]

    record = {
        "notificationId": str(uuid.uuid4()),
        "eventType": event.get("eventType", routing_key),
        "routingKey": routing_key,
        "orderId": order_id,
        "userId": user_id,
        "userEmail": user_email,
        "channels": channels,
        "subject": subject,
        "message": message,
        "dispatchedAt": datetime.now(timezone.utc).isoformat(),
    }

    logger.info(
        "[DISPATCHED %s] orderId=%s userId=%s subject='%s' msg='%s'",
        ",".join(channels),
        order_id,
        user_id,
        subject,
        message,
    )

    if redis_client:
        serialized = json.dumps(record)
        await redis_client.lpush("notifications:all", serialized)
        await redis_client.ltrim("notifications:all", 0, 199)
        await redis_client.lpush(f"notifications:order:{order_id}", serialized)
        await redis_client.lpush(f"notifications:user:{user_id}", serialized)


async def consume_events() -> None:
    while True:
        try:
            connection = await aio_pika.connect_robust(RABBITMQ_URL)
            async with connection:
                channel = await connection.channel()
                await channel.set_qos(prefetch_count=10)
                exchange = await channel.declare_exchange(
                    EXCHANGE_NAME, aio_pika.ExchangeType.TOPIC, durable=True
                )

                bindings = [
                    ("notification.order.paid.queue", "order.paid"),
                    ("notification.order.ready.queue", "order.ready"),
                    ("notification.order.delivered.queue", "order.delivered"),
                ]

                async def make_handler(rk: str):
                    async def _on_message(message: aio_pika.IncomingMessage):
                        async with message.process():
                            payload = json.loads(message.body.decode("utf-8"))
                            await dispatch_notification(rk, payload)
                    return _on_message

                for queue_name, routing_key in bindings:
                    queue = await channel.declare_queue(queue_name, durable=True)
                    await queue.bind(exchange, routing_key=routing_key)
                    await queue.consume(await make_handler(routing_key))

                logger.info("Connected to RabbitMQ and consuming order.paid, order.ready, order.delivered")
                await asyncio.Future()
        except asyncio.CancelledError:
            logger.info("Notification consumer cancelled")
            break
        except Exception as exc:
            logger.warning("RabbitMQ consumer error (%s), reconnecting in 3s...", exc)
            await asyncio.sleep(3)


@asynccontextmanager
async def lifespan(_: FastAPI):
    global redis_client, consumer_task
    redis_client = aioredis.from_url(REDIS_URL, decode_responses=True)
    consumer_task = asyncio.create_task(consume_events())
    try:
        yield
    finally:
        if consumer_task:
            consumer_task.cancel()
            try:
                await consumer_task
            except asyncio.CancelledError:
                pass
        if redis_client:
            await redis_client.aclose()


app = FastAPI(title="Notification Service", version="1.0.0", lifespan=lifespan)


@app.get("/health")
async def health():
    return {"status": "UP", "service": "notification-service"}


@app.get("/api/notifications")
async def list_notifications(limit: int = 50) -> List[Dict[str, Any]]:
    if not redis_client:
        return []
    items = await redis_client.lrange("notifications:all", 0, max(0, limit - 1))
    return [json.loads(i) for i in items]


@app.get("/api/notifications/order/{order_id}")
async def get_order_notifications(order_id: str) -> List[Dict[str, Any]]:
    if not redis_client:
        return []
    items = await redis_client.lrange(f"notifications:order:{order_id}", 0, -1)
    return [json.loads(i) for i in items]


@app.get("/api/notifications/user/{user_id}")
async def get_user_notifications(user_id: str) -> List[Dict[str, Any]]:
    if not redis_client:
        return []
    items = await redis_client.lrange(f"notifications:user:{user_id}", 0, -1)
    return [json.loads(i) for i in items]
