# 第三方软件和模型

| 交付组件 | 版本 | 许可证及随附材料 |
|---|---|---|
| PDF.js 浏览器模块 | 4.10.38 | Apache-2.0，见 `vendor/pdfjs/LICENSE` |
| PDF.js CMaps 和标准字体 | 随 PDF.js 4.10.38 | 各 CMap 采用目录内 Adobe 声明，标准字体采用所附 Foxit 和 Liberation 许可文件 |
| Tesseract.js 和 Tesseract.js-core | 5.1.1 | Apache-2.0，见 `vendor/tesseract/LICENSE.md` 和 `vendor/tesseract/core/LICENSE` |
| Tesseract tessdata_fast 的 eng、chi_sim、chi_tra | 4.1.0 | Apache-2.0，见 `vendor/tesseract/models/LICENSE` |
| pdf-lib | 1.17.1 | MIT，见 `vendor/pdf-lib/LICENSE.md` |
| Mammoth 浏览器版 | 1.11.0 | BSD-2-Clause，见 `vendor/mammoth/LICENSE` |
| Apple Vision | macOS 系统框架 | 通过系统 SDK 调用，使用系统许可。交付包不分发 Apple 框架和模型 |

浏览器库取自 npm 对应版本发行包，语言模型取自 Tesseract 的 `tessdata_fast` 发行标签。发行文件及模型的 SHA-256 见 `vendor/SHA256SUMS`。npm 浏览器发行包的潜在依赖许可字段及相邻版权文件汇总在 `vendor/notices`。Web 应用没有分发 npm 的 Node 原生模块。

- [PDF.js 发行版本](https://github.com/mozilla/pdf.js/releases/tag/v4.10.38)
- [Tesseract.js 发行版本](https://github.com/naptha/tesseract.js/releases/tag/v5.1.1)
- [tessdata_fast 4.1.0 模型](https://github.com/tesseract-ocr/tessdata_fast/tree/4.1.0)
- [pdf-lib 发行版本](https://github.com/Hopding/pdf-lib/releases/tag/v1.17.1)
- [Mammoth 发行包](https://www.npmjs.com/package/mammoth/v/1.11.0)
