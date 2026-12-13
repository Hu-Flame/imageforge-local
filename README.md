# ImageForge Local

在浏览器里批量转换、压缩和编辑图片。解压即可离线使用，图片处理全程在本机完成。

Offline batch image conversion and editing in your browser. Images stay on your device. The interface is in Simplified Chinese.

[在线使用](https://hu-flame.github.io/imageforge-local/) · [下载离线版](https://github.com/Hu-Flame/imageforge-local/releases) · [使用说明](outputs/README.md) · [更新日志](CHANGELOG.md)

![ImageForge Local 批量转换界面，展示四张内置示例图和原图与处理结果的分屏对比](logs/desktop.png)

## 快速开始

1. 从 Releases 下载 `ImageForge-Local.zip` 并完整解压。
2. 用桌面版 Chrome 或 Edge 打开解压目录中的 `index.html`。
3. 使用内置示例图试手，或将自己的图片拖入队列。

已检出源码时，可直接打开 [outputs/index.html](outputs/index.html)。应用无需安装或构建。需要回环 HTTP 服务时，可使用 `outputs/` 内的 Python 启动器。

## 功能

| 功能 | 支持范围 |
| --- | --- |
| 导入 | PNG、JPEG、WebP、BMP、GIF、SVG、AVIF，可选择文件夹。动画取静态帧。 |
| 转换 | PNG、JPEG、WebP、24-bit BMP、多尺寸 ICO。支持分屏预览、裁剪缩放、SVG 高清栅格化、文字和 Logo 水印。 |
| 排版 | 横纵拼接、网格切图、按队列合并 PDF，可选原图尺寸或 A4 页面。 |
| 导出 | 单张下载、ZIP、Base64 Data URL、浏览器支持时写入本地目录。 |
| 屏幕取模 | 1-bit 黑白、Floyd–Steinberg 抖动、RGB565，可下载 C 数组和二进制。 |

AVIF 解码、保存到文件夹和自动复制受浏览器能力与权限影响。兼容说明、画布和导出容量限制见[使用说明](outputs/README.md)。

## 开发与验证

```sh
node outputs/test_verify.mjs
python -B work/package.py
```

Node 自检覆盖 BMP、ICO、ZIP、PDF、SVG、AVIF 过滤、Base64 和屏幕取模。打包脚本使用 Python 标准库，生成便携 ZIP 和 SHA-256 校验文件。常规使用只需要浏览器。

[架构与接口](docs/README.md) · [验收与修复清单](outputs/验收与修复清单.md) · [贡献指南](CONTRIBUTING.md)

本项目采用 [MIT 许可证](LICENSE)。
