# 部署到阿里云 ECS

站点是纯静态产物，`npm run build` 之后整目录覆盖 nginx 的 web root。

## 目标

| 项 | 值 |
| --- | --- |
| 实例 | 阿里云 ECS（cn-shanghai，Ubuntu 26.04） |
| 实例 ID | i-uf6246wjhfoc56ne2gls |
| 公网 IP | 47.103.59.166 |
| 域名 | flashxlab.com / www.flashxlab.com（阿里云 DNS，直连 ECS，acme.sh 签发 Let's Encrypt 证书） |
| web root | /var/www/jiandou-projects-site |
| vhost | /etc/nginx/sites-available/flashxlab（443 + 80 跳转）、jiandou-projects-site（default_server，80） |
| 访问方式 | `workbench connect -i <实例ID>` / `workbench exec` / `workbench upload` |

安全组放行 TCP 22 / 3389 / 80 / 443。两个 vhost 共用同一个 web root：
`flashxlab` 走 443（HTTP/2 + HSTS，证书 `/etc/nginx/ssl/flashxlab.com/`，acme.sh 续期），
`jiandou-projects-site` 是 80 的 default_server。

## 一次完整发布

```bash
npm run build

# 只打包构建产物，避免把 node_modules 带上去；COPYFILE_DISABLE 防止 macOS 的 ._ 文件
COPYFILE_DISABLE=1 tar czf /tmp/flashxlab-site.tar.gz -C dist .

workbench upload /tmp/flashxlab-site.tar.gz /tmp/ -i i-uf6246wjhfoc56ne2gls -f

workbench exec -i i-uf6246wjhfoc56ne2gls -c '
set -e
rm -rf /var/www/jiandou-projects-site/*
tar xzf /tmp/flashxlab-site.tar.gz -C /var/www/jiandou-projects-site
chown -R www-data:www-data /var/www/jiandou-projects-site
nginx -t && systemctl reload nginx
'
```

`workbench upload` 只能写进可写路径，所以压缩包先落到 `/tmp`，再用 root 解包到 web root。

## 校验

```bash
curl -sI https://flashxlab.com/ | head -n 1                 # 200
curl -s https://flashxlab.com/ | grep -o '<title>[^<]*'     # flashCat — Mac 上的本地 AI 控制台 · flashXLab
curl -s https://flashxlab.com/en/ | grep -o '<title>[^<]*'  # flashCat — The local AI console for Mac · flashXLab
curl -s https://flashxlab.com/ja/ | grep -o '<title>[^<]*'  # flashCat — Mac のためのローカル AI コンソール · flashXLab
curl -s https://flashxlab.com/en/ | grep -o 'rel="canonical" href="[^"]*"'  # https://flashxlab.com/en/
curl -sI https://flashxlab.com/assets/overview.webp | grep -i content-type  # image/webp
curl -sI https://flashxlab.com/assets/og.jpg | grep -i content-type         # image/jpeg
curl -sI http://47.103.59.166/ | head -n 1                  # 200（IP 直连）
```

发布后建议再用浏览器过一遍：深浅色切换、三语切换（`/`、`/en/`、`/ja/` 都应直接可访问）、
图库三个标签、复制按钮拿到的 base URL，以及手机宽度下导航里的下载按钮。

## 回滚

产物没有版本目录，回滚 = 重新上传上一版 `dist`。发版前建议保留一份：

```bash
workbench exec -i i-uf6246wjhfoc56ne2gls -c 'tar czf /tmp/site-backup-$(date +%Y%m%d-%H%M).tar.gz -C /var/www/jiandou-projects-site .'
```

## nginx 配置（服务器现状）

`/etc/nginx/sites-available/flashxlab`（正式站点，443）：

```nginx
server {
    listen 443 ssl;
    http2 on;
    server_name flashxlab.com www.flashxlab.com;

    root /var/www/jiandou-projects-site;
    ssl_certificate     /etc/nginx/ssl/flashxlab.com/fullchain.pem;
    ssl_certificate_key /etc/nginx/ssl/flashxlab.com/key.pem;
    # gzip / no-store / assets 7 天缓存，与下面的 80 配置一致
}

server {
    listen 80;
    server_name flashxlab.com www.flashxlab.com;
    return 301 https://$host$request_uri;
}
```

`/etc/nginx/sites-available/jiandou-projects-site`（80 default_server，IP 直连与旧域名）：

```nginx
server {
    listen 80 default_server;
    listen [::]:80 default_server;
    server_name jiandou.org www.jiandou.org dev.jiandou.org _;

    root /var/www/jiandou-projects-site;
    index index.html;

    charset utf-8;

    gzip on;
    gzip_vary on;
    gzip_min_length 1024;
    gzip_types text/plain text/css application/javascript application/json image/svg+xml;

    location = /index.html {
        add_header Cache-Control "no-store" always;
        try_files /index.html =404;
    }

    location ^~ /assets/ {
        add_header Cache-Control "public, max-age=604800" always;
        try_files $uri =404;
    }

    location / {
        add_header Cache-Control "no-store" always;
        try_files $uri $uri/ /index.html;
    }
}
```

注：`dev.jiandou.org` 走 Cloudflare，但该域名未做 ICP 备案，中国内地线路会返回 403
`Non-compliance ICP Filing`，所以正式入口用 `flashxlab.com`（阿里云 DNS 直连 ECS）。

对应到 Vite 产物：`/assets/*` 是带 hash 的 js/css 与图片，7 天缓存安全；
`index.html` 与其余路径 `no-store`，改版后刷新即生效。`.mp4` 由 nginx 默认 mime.types 映射为 `video/mp4`。

## 打包注意

在 macOS 上打 tar 会带上 AppleDouble `._*` 文件，用 `COPYFILE_DISABLE=1` 关掉：

```bash
COPYFILE_DISABLE=1 tar czf /tmp/flashxlab-site.tar.gz -C dist .
```
