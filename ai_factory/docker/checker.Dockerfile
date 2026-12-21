# Checker: середовище незалежної перевірки.
# Тут виконується код кандидата, тому образ мінімальний:
# лише PHP + Composer, без Claude Code, без ключів, без інструментів мережі.
# Мережу, права та ліміти задає контролер (factory.py) під час `docker run`.
# Та сама база, що й в agent.Dockerfile: агент і checker запускають тести в однаковому PHP.
FROM php:8.5-cli

RUN apt-get update \
 && apt-get install -y --no-install-recommends unzip git \
 && rm -rf /var/lib/apt/lists/* \
 && php -m | grep -qi '^pdo_sqlite$'
COPY --from=composer:2 /usr/bin/composer /usr/bin/composer

# Контейнер запускається від імені звичайного користувача (-u uid:gid),
# тому HOME і кеш Composer — у /tmp, а не в /root.
ENV HOME=/tmp \
    COMPOSER_HOME=/tmp/composer \
    COMPOSER_CACHE_DIR=/cache/composer

WORKDIR /work
CMD ["php", "-v"]
