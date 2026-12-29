# CodeQ — منصة الأسئلة البرمجية بالذكاء الاصطناعي

منصة ويب عربية (RTL) لطرح الأسئلة البرمجية والحصول على إجابات وشروحات أكواد، بمعمارية محلية أولًا (Local-First): المحادثات تحفظ في متصفحك، ولا يلزم مفتاح API للبدء.

**المنصة الحية:** https://mokashreef.github.io/codeq/

## كيف يعمل الذكاء الاصطناعي

- **محلي في المتصفح:** WebLLM (`@mlc-ai/web-llm`) عبر WebGPU لتشغيل نماذج صغيرة على جهاز المستخدم (`src/ai/webllm-provider.js` و`webgpu-detect.js`).
- **مزودات سحابية:** Puter وPollinations (`src/ai/puter-provider.js`، `pollinations-provider.js`) دون مفتاح من المستخدم.
- **مفتاحك الخاص (اختياري):** مزود مخصص BYOK (`src/ai/custom-provider.js`) يحفظ في المتصفح فقط.
- يدير التبديل بين المزودات `src/ai/provider-manager.js`، ويوضح مصدر كل إجابة.

## المزايا

- واجهة عربية RTL بوضعين فاتح وداكن (`src/ui/theme.js`).
- عرض Markdown وتلوين أكواد بـ Marked وHighlight.js مع أزرار نسخ (`src/ui/markdown.js`).
- حفظ الجلسات والمحادثات محليًا في IndexedDB (`src/storage/`) مع بحث ومفضلة وتصدير/استيراد.
- نشر آلي على GitHub Pages عبر GitHub Actions (`.github/workflows/`).

## التقنيات والبنية

JavaScript (ES Modules) وVite 6 للبناء، وVitest للاختبارات (`tests/`، 6 ملفات). لا خادم خلفي في الإصدار الحالي؛ مجلد `legacy/` يحتفظ بالنسخة القديمة ولا يمثل المعمارية الحالية.

## التشغيل محليًا

المتطلبات: Node.js 18+.

```bash
git clone https://github.com/mokashreef/codeq.git
cd codeq
npm install
npm run dev     # http://localhost:5173
npm run test
npm run build
```

## الترخيص

لا يوجد ملف LICENSE في المستودع حاليًا رغم إشارة نسخة سابقة إلى MIT؛ جميع الحقوق محفوظة لصاحبه ما لم يضف رخصة صريحة.

بواسطة Mohammad Abu Kashreef — Code Elta6ur.
