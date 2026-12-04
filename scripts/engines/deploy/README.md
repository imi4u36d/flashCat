# flashCat 站点镜像部署（可选）

App 默认直接读 GitHub `packs` release，不需要这一套。只有想从 flashxlab.com
（或自己的静态站点）下载归档时，才在站点服务器上部署下面的定时任务。

前提：nginx 直接服务一个目录，且 `/flashcat/packs/pack-index.json` 不会落到 SPA
的 `index.html` 回退上。

```bash
# 1. 安装脚本
sudo install -m 0755 scripts/engines/site-refresh.sh /usr/local/bin/flashcat-site-refresh

# 2. 准备目录（按你的实际站点路径改）并让 nginx 用户可写
sudo mkdir -p /var/www/flashxlab/flashcat/packs
sudo chown -R www-data:www-data /var/www/flashxlab/flashcat/packs

# 3. 配置目录；UPSTREAM_INDEX_URL 不用改，默认就是 GitHub packs 索引
sudo tee /etc/flashcat-site-refresh.env >/dev/null <<'EOF'
SITE_PACKS_DIR=/var/www/flashxlab/flashcat/packs
EOF

# 4. 安装 timer（每 20 分钟一次）
sudo install -m 0644 scripts/engines/deploy/systemd/flashcat-site-refresh.service /etc/systemd/system/
sudo install -m 0644 scripts/engines/deploy/systemd/flashcat-site-refresh.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now flashcat-site-refresh.timer

# 5. 手动跑一次并看日志
sudo systemctl start flashcat-site-refresh.service
journalctl -u flashcat-site-refresh -n 50 --no-pager
```

首次运行会从 GitHub 索引把现有归档下载到 `SITE_PACKS_DIR`，之后只下载新增版本。
如果不想等首次下载，也可以先把 `make pack-site-local` 生成的 `vendor/site/packs/`
整个上传到该目录，脚本会复用已有文件。

把 `src-tauri/src/packs.rs` 的 `REMOTE_INDEX_URLS` 里 flashxlab.com 那一行取消注释
并重新构建 App，才会同时读站点索引；否则 App 继续只读 GitHub。

- 服务默认以 `www-data` 运行；nginx 用户不是它时改 service 里的 `User=`/`Group=`。
- 脚本用 `flock` 防重入，下载大文件时不会叠跑。
- 下载失败不会写坏索引：该条保留 GitHub 绝对地址作为兜底，并在 journal 里记警告。
- 站点索引是原子替换的；App 不会读到半份 JSON。
