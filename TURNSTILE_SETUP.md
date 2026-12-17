# 人机验证配置

注册和角色发布使用 Cloudflare Turnstile。服务端会校验每次提交的令牌；正式环境缺少密钥时会拒绝这些提交。

正式环境需要配置：

- 前端构建变量 `VITE_TURNSTILE_SITE_KEY`：Turnstile 站点密钥。构建前设置。
- 后端运行变量 `TURNSTILE_SECRET_KEY`：对应的私密密钥。不要提交到仓库或放进前端。
- 在 Cloudflare Turnstile 控制台把正式网站域名加入该组件的允许域名。

本地开发默认使用 Cloudflare 官方测试密钥，仅用于验证接线；不能把测试密钥用于正式环境。修改前端密钥后需要重新构建前端。
