# Flappy Bird（广州 / 深圳双地图版）

一个单文件 HTML 小游戏，以及由它改写的微信小游戏工程。纯单机、无外部依赖、无联网。

## 在线试玩

手机或电脑浏览器直接打开：**https://landjack.github.io/flappy-bird/**

本地则直接用浏览器打开 `flappy_bird.html`（或与它一致的 `index.html`）即可，无需构建、无需服务器。

- 点击 / 触摸 / 按 `Space`、`↑`、`W` 拍翅
- 开局可选 **广州 / 深圳** 两张地图，各自拥有独立配色与地标天际线：
  - 广州：广州塔（小蛮腰）、中信广场、广州国际金融中心、周大福金融中心
  - 深圳：平安金融中心、京基100、华润大厦（春笋）、地王大厦
- 穿过管道 +1 分；撞管或落地即结束，可点击任意位置或按 `Space` / `Enter` / `R` 重开
- 最高分按城市分别保存在浏览器本地（`localStorage`）
- 奖牌分四档：铜 10 / 银 20 / 金 30 / 铂金 40 分
- 开始页按 `←` / `→` 可切换城市

## 目录结构

```
flappy_bird.html            浏览器可玩的单文件版本（内联 CSS / Canvas / JS）
index.html                  flappy_bird.html 的副本，作为 GitHub Pages 默认入口
wechat-minigame/            微信小游戏工程（可导入微信开发者工具）
  ├─ game.js                游戏逻辑与 Canvas 界面（单文件）
  ├─ game.json              竖屏配置
  ├─ project.config.json    compileType: game，appid 需替换为你的 AppID
  └─ audio/                 自合成音效 flap / score / hit / thud.wav
```

## 微信小游戏说明

- 定位：个人主体 + 纯单机 + 后续 IAA 广告变现
- 当前 `project.config.json` 中 `appid` 为占位 `touristappid`，注册个人小游戏账号后替换
- 游戏内名称为占位「拍翅小鸟」，上架前建议改为原创中文名
- 正式上线需按微信公众平台要求完成备案、资质审核等流程
