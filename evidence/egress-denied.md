# Відмови egress-проксі

Витяг із `docker logs factory-egress`: усі запити зі статусом TCP_DENIED, згруповані. Ініціатор кожного запиту в журналі не вказаний. Під час запуску 20261228-162004-eb2a відмов не було: 277 з’єднань з api.nuget.org і 30 з api.anthropic.com.

```
      1 2026-12-20 TCP_DENIED/403 CONNECT example.org:443
     60 2026-12-23 TCP_DENIED/403 CONNECT httpbin.org:443
     20 2026-12-23 TCP_DENIED/403 GET http://200.0.0.100/
      1 2026-12-27 TCP_DENIED/403 CONNECT example.com:443
      1 2026-12-27 TCP_DENIED/403 CONNECT github.com:443
```
