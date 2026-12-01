# i18n phase 1 — string inventory

State: the public shell and the home screen are English-complete (verified by counting
Arabic text nodes on the rendered page: only the wordmark, the switch label and the
no-JS fallback remain). Every other screen is still fully Arabic on purpose.

The Arabic source strings below were collected from the rendered TEST build, so the
next pass can add them to `src/i18n.js` without re-hunting. Data from merchants
(product names, seller names) is not translated — only UI labels.

## Store sector page
- › كل الأقسام → All sections
- توصيل لبابك · الدفع عند الاستلام → Delivery to your door · Cash on delivery
- بحث بالاسم → Search by name
- Groups: بقالة → Groceries · فاكهة → Fruit · خضار → Vegetables · لحوم ودواجن → Meat and poultry · منظفات وعناية → Cleaning and care
- Group sub-lines: ألبان وأرز وزيوت ومعلبات → Dairy, rice, oils and canned goods · اطلب بالكيلو → Order by the kilo · منظفات وعناية شخصية وأطفال → Personal and baby care
- Aisles: الكل → All · ألبان وأجبان → Dairy and cheese · أرز ومكرونة → Rice and pasta · زيوت وسمن → Oils and ghee · معلبات → Canned goods · مشروبات → Drinks · سناكس وحلويات → Snacks and sweets · مخبوزات → Bakery · بن وشاي → Coffee and tea
- Patterns: `<n> منتج` → `<n> products` · `عرض السلة · <n>` → `View cart · <n>` · `<unit> · <aisle>` → translated unit + aisle (units: عبوة pack, كيس bag, باكو pack, علبة box, كرتونة carton, باكيت packet, برطمان jar, كيلو kg)

## Still to enumerate
- Product sheet, search results, cart page and checkout, auth screens, orders, support,
  and every authenticated screen (phase 2).
