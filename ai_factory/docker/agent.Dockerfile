# Agent: середовище для LLM-ролей (автор тестів, виконавець).
# Містить те саме PHP, що й checker (щоб агент міг запускати публічні тести),
# плюс Claude Code. Контролер монтує лише потрібні теки й передає токен через змінну.
FROM php:8.5-cli

ARG CLAUDE_CODE_VERSION=2.1.351

RUN apt-get update \
 && apt-get install -y --no-install-recommends unzip git ripgrep nodejs npm ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && php -m | grep -qi '^pdo_sqlite$' \
 && npm install -g "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}" \
 && npm cache clean --force
COPY --from=composer:2 /usr/bin/composer /usr/bin/composer

# HOME монтується контролером окремо для кожної ролі задачі:
# там Claude Code зберігає сесії, тож роботу можна продовжити після збою (--resume).
ENV HOME=/agent-home \
    COMPOSER_HOME=/tmp/composer \
    DISABLE_AUTOUPDATER=1 \
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1

WORKDIR /work
CMD ["claude", "--version"]
