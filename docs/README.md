# ImageForge Local · 结构和验证计划

2026-12-13。完整便携目录为 [outputs](../outputs/)，直接打开 [outputs/index.html](../outputs/index.html)。应用通过 defer 顺序加载普通脚本，兼容 file 协议。每个脚本用局部作用域挂到 globalThis.IF，小模块也可由 Node 自检直接导入。无网络请求，无第三方运行时。

- index.html、styles.css、icons.js 负责导航、可排序队列、可缩放画布、参数、操作反馈。demo.js 的 IF.makeDemos() 生成四张 File。
- pipeline.js 通过 IF.isSupportedFile(file) 过滤输入，提供 IF.canvas(w,h)、IF.dispose(canvas)、IF.decode(file,svgScale=1,minSvgEdge=0)、IF.transform(source,settings,logo) 和缩略图。AVIF 由浏览器原生解码。IF.svgDimensions(attrs,scale=1,minSvgEdge=0) 与实际绘制共享尺寸推算，先放大矢量视口再绘制。stitch.js 计算拼接布局并逐一绘制，按整数边界切片。
- encoders.js 实现 IF.encodeBMP(w,h,rgba)、IF.encodeICO([{size,png}])、IF.encode(canvas,settings) → Promise<Blob>。zip.js 提供 new IF.ZipWriter()，异步 add(name,blob)，同步 finish() → Blob。
- pdf.js 提供 new IF.PdfWriter({layout,margin})。layout 可取 auto、portrait、landscape，margin 可取 none、narrow、normal。每页按队列顺序调用 add(jpeg,width,height)，传入 8 位三通道 JPEG 的 Uint8Array。blob() 按分片创建 PDF 供下载，finish() 返回连续 Uint8Array 供自检。按累计字节数记录每个对象的起点，最后写 xref、trailer 和 startxref。
- PdfWriter 的可选 title 参数用于检验多字节字符的偏移，可写入 UTF-8 XMP 流。默认不写元数据，界面导出不会带入文件名或路径。
- app.js 在合并 PDF 时复用串行转换管线，独立传入 JPEG 参数。下载失败的提示独立于大图预览重建。IF.imageDataURL(input,mime,signal) 按 192 KiB 分块读取 Blob 或 Uint8Array，使用原生 toBase64 或单字节转换后调用 btoa，避免将数组展开为函数参数。参数改变时中止旧读取，自动复制受限时可手动复制。
- c-array.js 的 IF.toArray(rgba,width,height,options) 生成预览像素、字节、代码。横向按行分组，纵向每 8 行一页，末尾补零。彩色以选定字节序传输。
- viewer.js 管理对比、平移、缩放及网格。app.js 统一管理状态、参数防抖、队列串行调度、过期结果回收、当前下载、批量命名与导出。先渲染选中项，其余逐张估算。写目录避免覆盖已有文件。
- start.bat、start.sh 通过本机 Python 标准库仅在回环地址服务便携目录，浏览器可直接打开。README.md 说明操作、兼容范围与资源边界。
- test_verify.mjs 用 Node 内置断言检查二进制、位序和长度。work 存放浏览器测试，logs 记录针对本次版本的实际结果。验证合成图、异常输入、菜单操作、输出解包及离线性。
