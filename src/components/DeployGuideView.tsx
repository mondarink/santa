import { useState } from 'react';
import { Check, Copy, Database, Lock, Server, ShieldAlert } from 'lucide-react';

interface DeployGuideViewProps {
  dbEngine?: 'postgres' | 'sqlite';
}

export function DeployGuideView({ dbEngine }: DeployGuideViewProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const copyBlock = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Ignore
    }
  };

  const postgresInitSql = `sudo -u postgres psql -c "CREATE USER santa_user WITH PASSWORD 'ПРИДУМАЙТЕ_ПАРОЛЬ';"
sudo -u postgres psql -c "CREATE DATABASE santa_db OWNER santa_user;"`;

  const streamSnippet = `# В файле /etc/nginx/stream.d/tcp443.conf добавьте ОДНУ строку в map:
map $ssl_preread_server_name $backend {
    cuddle.su         nginx_web;
    www.cuddle.su     nginx_web;
    santa.cuddle.su   nginx_web;
    default           xray_vpn;
}`;

  const nginxHttpOnly = `server {
    listen 80;
    server_name santa.cuddle.su;

    location /.well-known/acme-challenge/ {
        root /var/www/certbot;
    }

    location / {
        return 301 https://$host$request_uri;
    }
}`;

  const nginxFullHttps = `server {
    listen 80;
    server_name santa.cuddle.su;

    location /.well-known/acme-challenge/ {
        root /var/www/certbot;
    }

    location / {
        return 301 https://$host$request_uri;
    }
}

server {
    listen 8443 ssl;
    server_name santa.cuddle.su;

    ssl_certificate /etc/letsencrypt/live/santa.cuddle.su/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/santa.cuddle.su/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_ciphers HIGH:!aNULL:!MD5;

    location / {
        proxy_pass http://127.0.0.1:3010;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}`;

  const systemdUnit = `[Unit]
Description=Secret Santa Yard App (santa.cuddle.su)
After=network.target postgresql.service

[Service]
Type=simple
WorkingDirectory=/var/www/santa-cuddle
Environment=NODE_ENV=production
Environment=PORT=3010
EnvironmentFile=/var/www/santa-cuddle/.env
ExecStart=/usr/bin/npx tsx server.ts
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target`;

  return (
    <div className="space-y-6">
      <section className="bg-white border border-black/5 rounded-2xl p-6 flex items-start gap-4">
        <ShieldAlert className="w-6 h-6 text-emerald-600 shrink-0 mt-0.5" />
        <div className="space-y-1.5">
          <h2 className="text-base font-bold text-[#1C1917]">
            Безопасная схема под ваш сервер (tcp443.conf + :8443 + :3010 + PostgreSQL 16)
          </h2>
          <p className="text-sm text-[#57534E] leading-relaxed">
            Конфиг <span className="font-mono text-xs">/etc/nginx/sites-enabled/card-web</span>,
            базы <span className="font-mono text-xs">cardbot</span> /{' '}
            <span className="font-mono text-xs">card_user</span>, порты{' '}
            <span className="font-mono text-xs">3000 / 3001 / 8001</span> и{' '}
            <span className="font-mono text-xs">xray_vpn</span> на порту{' '}
            <span className="font-mono text-xs">8444</span> не затрагиваются вообще. Сейчас
            используется БД:{' '}
            <span className="font-mono text-xs font-semibold">
              {dbEngine === 'postgres' ? 'PostgreSQL 16' : 'SQLite (локально)'}
            </span>
            .
          </p>
        </div>
      </section>

      <section className="bg-white border border-black/5 rounded-2xl p-6 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Database className="w-4 h-4 text-[#E54B5E]" />
            <h3 className="text-sm font-bold text-[#1C1917]">
              1. Изолированная БД santa_db в PostgreSQL 16
            </h3>
          </div>
          <button
            onClick={() => copyBlock('pg', postgresInitSql)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#1C1917] rounded-lg"
          >
            {copiedKey === 'pg' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            {copiedKey === 'pg' ? 'Скопировано' : 'Копировать'}
          </button>
        </div>
        <pre className="p-4 bg-stone-900 text-stone-100 rounded-xl text-xs font-mono overflow-x-auto leading-relaxed">
          {postgresInitSql}
        </pre>
      </section>

      <section className="bg-white border border-black/5 rounded-2xl p-6 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Server className="w-4 h-4 text-[#E54B5E]" />
            <h3 className="text-sm font-bold text-[#1C1917]">
              2. Маршрутизация SNI в /etc/nginx/stream.d/tcp443.conf
            </h3>
          </div>
          <button
            onClick={() => copyBlock('stream', streamSnippet)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#1C1917] rounded-lg"
          >
            {copiedKey === 'stream' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            {copiedKey === 'stream' ? 'Скопировано' : 'Копировать'}
          </button>
        </div>
        <pre className="p-4 bg-stone-900 text-stone-100 rounded-xl text-xs font-mono overflow-x-auto leading-relaxed">
          {streamSnippet}
        </pre>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white border border-black/5 rounded-2xl p-6 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-[#E54B5E]" />
              <h3 className="text-sm font-bold text-[#1C1917]">
                3а. Временный конфиг до выпуска SSL (/etc/nginx/sites-available/santa-web)
              </h3>
            </div>
            <button
              onClick={() => copyBlock('http', nginxHttpOnly)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#1C1917] rounded-lg"
            >
              {copiedKey === 'http' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedKey === 'http' ? 'Скопировано' : 'Копировать'}
            </button>
          </div>
          <pre className="p-4 bg-stone-900 text-stone-100 rounded-xl text-xs font-mono overflow-x-auto leading-relaxed">
            {nginxHttpOnly}
          </pre>
        </section>

        <section className="bg-white border border-black/5 rounded-2xl p-6 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-[#1C1917]">
              3б. Финальный HTTPS-конфиг на :8443 (после certbot certonly)
            </h3>
            <button
              onClick={() => copyBlock('https', nginxFullHttps)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#1C1917] rounded-lg"
            >
              {copiedKey === 'https' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedKey === 'https' ? 'Скопировано' : 'Копировать'}
            </button>
          </div>
          <pre className="p-4 bg-stone-900 text-stone-100 rounded-xl text-xs font-mono overflow-x-auto leading-relaxed">
            {nginxFullHttps}
          </pre>
        </section>
      </div>

      <section className="bg-white border border-black/5 rounded-2xl p-6 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-[#1C1917]">
            4. Юнит /etc/systemd/system/santa-cuddle.service
          </h3>
          <button
            onClick={() => copyBlock('systemd', systemdUnit)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#1C1917] rounded-lg"
          >
            {copiedKey === 'systemd' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            {copiedKey === 'systemd' ? 'Скопировано' : 'Копировать'}
          </button>
        </div>
        <pre className="p-4 bg-stone-900 text-stone-100 rounded-xl text-xs font-mono overflow-x-auto leading-relaxed">
          {systemdUnit}
        </pre>
      </section>
    </div>
  );
}
