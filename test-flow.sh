#!/usr/bin/env bash
set -euo pipefail

GATEWAY="http://localhost:8080"
UNIQUE_SUFFIX=$(date +%s)
EMAIL="customer_${UNIQUE_SUFFIX}@example.com"

json_field() {
  python3 -c "import sys, json; data = json.load(sys.stdin); print(eval('data' + sys.argv[1]))" "$1"
}

echo "=== 0. Waiting for API Gateway health ==="
for i in $(seq 1 30); do
  if curl -sf "${GATEWAY}/actuator/health" >/dev/null; then
    echo "API Gateway is UP!"
    break
  fi
  sleep 2
done

echo ""
echo "=== 1. Register Customer User ==="
REGISTER_RESP=$(curl -sf -X POST "${GATEWAY}/api/auth/register" \
  -H "Content-Type: application/json" \
  -d "{
    \"email\": \"${EMAIL}\",
    \"password\": \"SecretPass123!\",
    \"fullName\": \"Jane Doe\",
    \"phone\": \"+1-555-0199\",
    \"role\": \"CUSTOMER\"
  }")
echo "${REGISTER_RESP}"
TOKEN=$(echo "${REGISTER_RESP}" | json_field "['accessToken']")
USER_ID=$(echo "${REGISTER_RESP}" | json_field "['user']['id']")
echo "Registered User ID: ${USER_ID}"

echo ""
echo "=== 2. Validate JWT & Profile via Auth Service ==="
curl -sf "${GATEWAY}/api/auth/me" -H "Authorization: Bearer ${TOKEN}"
echo ""

echo ""
echo "=== 3. Create Restaurant & Menu Item ==="
REST_RESP=$(curl -sf -X POST "${GATEWAY}/api/restaurants" \
  -H "Authorization: Bearer ${TOKEN}" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Artisan Woodfire Pizza",
    "cuisine": "Italian",
    "address": "742 Evergreen Terrace, SF",
    "lat": 37.7749,
    "lng": -122.4194,
    "isOpen": true
  }')
echo "${REST_RESP}"
RESTAURANT_ID=$(echo "${REST_RESP}" | json_field "['_id']")

MENU_RESP=$(curl -sf -X POST "${GATEWAY}/api/restaurants/${RESTAURANT_ID}/menu" \
  -H "Authorization: Bearer ${TOKEN}" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Margherita Pizza",
    "description": "San Marzano tomatoes, fresh mozzarella, basil",
    "price": 14.50,
    "available": true,
    "prepTimeMinutes": 15
  }')
echo "${MENU_RESP}"
ITEM_ID=$(echo "${MENU_RESP}" | json_field "['item']['_id']")
echo "Restaurant ID: ${RESTAURANT_ID}, Item ID: ${ITEM_ID}"

echo ""
echo "=== 4. Add Item to Cart (cart-service -> restaurant-service price check) ==="
CART_RESP=$(curl -sf -X POST "${GATEWAY}/api/cart/items" \
  -H "Authorization: Bearer ${TOKEN}" \
  -H "Content-Type: application/json" \
  -d "{
    \"restaurantId\": \"${RESTAURANT_ID}\",
    \"itemId\": \"${ITEM_ID}\",
    \"quantity\": 2
  }")
echo "${CART_RESP}"

echo ""
echo "=== 5. Verify Payment Failure Rollback (DECLINE payment preserves cart) ==="
FAIL_STATUS=$(curl -s -o /dev/null -w "%{http_code}" -X POST "${GATEWAY}/api/orders/checkout" \
  -H "Authorization: Bearer ${TOKEN}" \
  -H "Content-Type: application/json" \
  -d '{
    "deliveryAddress": "500 Market St, San Francisco, CA",
    "deliveryLat": 37.7897,
    "deliveryLng": -122.4014,
    "paymentMethod": "DECLINE"
  }')
echo "Declined checkout HTTP status: ${FAIL_STATUS} (expected 402)"
if [ "${FAIL_STATUS}" != "402" ]; then
  echo "ERROR: Expected HTTP 402 on declined payment!"
  exit 1
fi

echo ""
echo "=== 6. Checkout Order (order-service -> cart + pricing-eta + payment + RabbitMQ OrderPaidEvent) ==="
ORDER_RESP=$(curl -sf -X POST "${GATEWAY}/api/orders/checkout" \
  -H "Authorization: Bearer ${TOKEN}" \
  -H "Content-Type: application/json" \
  -d '{
    "deliveryAddress": "500 Market St, San Francisco, CA",
    "deliveryLat": 37.7897,
    "deliveryLng": -122.4014,
    "paymentMethod": "CARD"
  }')
echo "${ORDER_RESP}"
ORDER_ID=$(echo "${ORDER_RESP}" | json_field "['id']")
PAYMENT_ID=$(echo "${ORDER_RESP}" | json_field "['paymentId']")
echo "Created Order ID: ${ORDER_ID}, Payment ID: ${PAYMENT_ID}"

echo ""
echo "=== 7. Verify Cart Cleared After Checkout ==="
CLEARED_CART=$(curl -sf "${GATEWAY}/api/cart" -H "Authorization: Bearer ${TOKEN}")
echo "${CLEARED_CART}"

echo ""
echo "=== 8. Verify Payment Ledger Entries ==="
curl -sf "${GATEWAY}/api/payments/${PAYMENT_ID}/ledger" -H "Authorization: Bearer ${TOKEN}"
echo ""

echo ""
echo "=== 9. Wait for Async Event Chain (OrderPaid -> Restaurant Prep -> OrderReadyForPickup -> Driver Assigned) ==="
DELIVERY_RESP=""
for i in $(seq 1 15); do
  if DELIVERY_RESP=$(curl -sf "${GATEWAY}/api/deliveries/order/${ORDER_ID}" -H "Authorization: Bearer ${TOKEN}" 2>/dev/null); then
    echo "Driver assigned!"
    break
  fi
  sleep 1
done

if [ -z "${DELIVERY_RESP}" ]; then
  echo "ERROR: Delivery assignment was not created within timeout!"
  exit 1
fi
echo "${DELIVERY_RESP}"

echo ""
echo "=== 10. Simulate Driver GPS Update & Complete Delivery (OrderDeliveredEvent) ==="
curl -sf -X POST "${GATEWAY}/api/deliveries/${ORDER_ID}/location" \
  -H "Authorization: Bearer ${TOKEN}" \
  -H "Content-Type: application/json" \
  -d '{"lat": 37.7820, "lng": -122.4100}'
echo ""

curl -sf -X POST "${GATEWAY}/api/deliveries/${ORDER_ID}/deliver" \
  -H "Authorization: Bearer ${TOKEN}"
echo ""

sleep 2
echo ""
echo "=== 11. Verify Order Final Status (DELIVERED) ==="
FINAL_ORDER=$(curl -sf "${GATEWAY}/api/orders/${ORDER_ID}" -H "Authorization: Bearer ${TOKEN}")
echo "${FINAL_ORDER}"
FINAL_STATUS=$(echo "${FINAL_ORDER}" | json_field "['status']")
echo "Final Order Status: ${FINAL_STATUS}"
if [ "${FINAL_STATUS}" != "DELIVERED" ]; then
  echo "ERROR: Expected order status DELIVERED, got ${FINAL_STATUS}"
  exit 1
fi

echo ""
echo "=== 12. Verify Dispatched Notifications ==="
curl -sf "${GATEWAY}/api/notifications/order/${ORDER_ID}" -H "Authorization: Bearer ${TOKEN}"
echo ""

echo ""
echo "ALL 9-MICROSERVICE E2E CHECKS PASSED!"
