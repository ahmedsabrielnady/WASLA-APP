-- Everyday grocery words behind search, the ones a customer in Shibin actually says:
-- جبنه، تونه، عيش، مسحوق، حفاضات، رضاعه. Same shape as the Egyptian dialect seed before it:
-- one row per word pointing at a concept, so search matches the idea instead of the spelling.
-- Data only: no code touched, and re-running it changes nothing.
with seed(term, concept, kind) as (values
 ('جبنه','جبنه','dialect'),('جبنة','جبنه','dialect'),('جبن','جبنه','dialect'),
 ('زبادي','زبادي','dialect'),('زبادى','زبادي','dialect'),('روب','زبادي','dialect'),
 ('زبده','زبده','dialect'),('زبدة','زبده','dialect'),
 ('قشطه','قشطه','dialect'),('قشطة','قشطه','dialect'),('قشدة','قشطه','dialect'),
 ('تونه','تونه','dialect'),('تونة','تونه','dialect'),
 ('سردين','سردين','standard'),('سردينه','سردين','dialect'),
 ('صلصه','صلصه','dialect'),('صلصة','صلصه','dialect'),('طماطم','صلصه','standard'),('بندوره','صلصه','dialect'),('بندورة','صلصه','dialect'),
 ('ذره','ذره','dialect'),('ذرة','ذره','dialect'),
 ('مشروم','مشروم','standard'),('فطر','مشروم','standard'),
 ('زيتون','زيتون','standard'),('زيتونه','زيتون','dialect'),
 ('دقيق','دقيق','standard'),('طحين','دقيق','standard'),
 ('ملح','ملح','standard'),
 ('عدس','عدس','standard'),
 ('فول','فول','standard'),('فول مدمس','فول','dialect'),('فول معلب','فول','dialect'),
 ('لوبيا','لوبيا','dialect'),
 ('فاصوليا','فاصوليا','standard'),('فصوليا','فاصوليا','dialect'),
 ('حمص','حمص','standard'),('حمص شام','حمص','dialect'),
 ('سميد','سميد','standard'),
 ('نشا','نشا','standard'),
 ('بهارات','بهارات','standard'),('توابل','بهارات','standard'),('بهار','بهارات','dialect'),
 ('سمنه','سمنه','dialect'),('سمنة','سمنه','dialect'),('سمن','سمنه','dialect'),
 ('خل','خل','standard'),
 ('حلاوه','حلاوه','dialect'),('حلاوة','حلاوه','dialect'),('حلاوه طحينيه','حلاوه','dialect'),
 ('طحينه','طحينه','dialect'),('طحينة','طحينه','dialect'),
 ('عسل','عسل','standard'),
 ('مربى','مربى','standard'),('مربي','مربى','dialect'),
 ('بسكويت','بسكويت','standard'),('بسكوت','بسكويت','dialect'),
 ('شيبسي','شيبسي','dialect'),('شيبسى','شيبسي','dialect'),('شيبس','شيبسي','dialect'),
 ('شوكولاته','شوكولاته','standard'),('شوكولاتة','شوكولاته','standard'),('شيكولاته','شوكولاته','dialect'),
 ('قهوه','قهوه','dialect'),('قهوة','قهوه','dialect'),('بن','قهوه','standard'),
 ('نسكافيه','نسكافيه','standard'),
 ('كاكاو','كاكاو','standard'),
 ('كركديه','كركديه','dialect'),('كركدية','كركديه','dialect'),
 ('ينسون','ينسون','standard'),
 ('حلبه','حلبه','dialect'),('حلبة','حلبه','dialect'),
 ('عصير','عصير','standard'),('عصائر','عصير','plural'),('عصاير','عصير','dialect'),
 ('كولا','كولا','standard'),('كوكاكولا','كولا','standard'),
 ('شراب','شراب','standard'),('شربات','شراب','dialect'),
 ('عيش','عيش','dialect'),('خبز','عيش','standard'),
 ('مسحوق','مسحوق','standard'),('مسحوق غسيل','مسحوق','dialect'),
 ('كلور','كلور','standard'),
 ('معطر','معطر','standard'),('معطر جو','معطر','dialect'),
 ('منعم','منعم','standard'),('منعم اقمشه','منعم','dialect'),
 ('مبيض','مبيض','standard'),
 ('سفنج','سفنج','standard'),('سفنجه','سفنج','dialect'),('سفنجة','سفنج','dialect'),('ليفه','سفنج','dialect'),
 ('سلك','سلك مواعين','dialect'),('سلك مواعين','سلك مواعين','dialect'),
 ('اكياس','اكياس','plural'),('أكياس','اكياس','plural'),('كيس','اكياس','standard'),('اكياس قمامه','اكياس','dialect'),('قمامه','اكياس','dialect'),('زباله','اكياس','dialect'),
 ('جردل','جردل','dialect'),('سطل','جردل','standard'),
 ('ممسحه','ممسحه','dialect'),('ممسحة','ممسحه','dialect'),('مساحه','ممسحه','dialect'),
 ('فرشاه','فرشاه','dialect'),('فرشاة','فرشاه','dialect'),
 ('حفاضات','حفاضات','plural'),('حفاظات','حفاضات','dialect'),('حفاضه','حفاضات','dialect'),
 ('مناديل','مناديل','standard'),('مناديل ورقيه','مناديل','dialect'),('مناديل مبلله','مناديل','dialect'),
 ('شامبو','شامبو','standard'),
 ('بلسم','بلسم','standard'),
 ('معجون','معجون','standard'),('معجون اسنان','معجون','dialect'),
 ('مزيل','مزيل','standard'),('مزيل عرق','مزيل','dialect'),
 ('كريم','كريم','standard'),
 ('شفره','شفره','dialect'),('شفرة','شفره','dialect'),('موس','شفره','dialect'),
 ('رضاعه','رضاعه','dialect'),('رضاعة','رضاعه','dialect'),('ببرونه','رضاعه','dialect'),('ببرونة','رضاعه','dialect'),('بزازه','رضاعه','dialect'),
 ('بودره','بودره','dialect'),('بودرة','بودره','dialect'),
 ('المونيوم','المونيوم','standard'),('فويل','المونيوم','dialect'),('ورق المونيوم','المونيوم','dialect'),
 ('اعواد','اعواد','plural'),('اعواد اسنان','اعواد','dialect'),('خله','اعواد','dialect'),('خلة','اعواد','dialect'),
 ('شماعه','شماعه','dialect'),('شماعة','شماعه','dialect'),('مشابك','شماعه','plural'),
 ('سفره','سفره','dialect'),('سفرة','سفره','dialect')
),
norm as (
  select distinct on (public.wasla_norm(term)) public.wasla_norm(term) as term, concept, kind
  from seed where public.wasla_norm(term) <> ''
  order by public.wasla_norm(term)

)
insert into public.search_concepts (term, concept, kind)
select term, concept, kind from norm
on conflict (term) do update set concept = excluded.concept, kind = excluded.kind;
