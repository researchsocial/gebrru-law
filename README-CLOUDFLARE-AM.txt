GEBRU LAW OFFICE — VERSION 10.1 | CLOUDFLARE WORKERS + D1 + PWA

Live URL: https://gebrru-law-office.gebre2050.workers.dev/
GitHub repository: gebrru-law-office

v10 ዋና ማሻሻያዎች
- የደንበኛ ቅጽ በቀጥታ POST /api/intake ይልካል፤ WhatsApp draft አይደለም።
- ለእያንዳንዱ ጥያቄ GLO-YYYY-XXXXXXXX የማጣቀሻ ቁጥር ይፈጠራል።
- Cloudflare D1 የደንበኛ እና የጉዳይ መረጃ ማከማቻ፣ case events እና audit log ይጠቀማል።
- /#track-case በማጣቀሻ ቁጥርና በስልክ የመጨረሻ 4 አሃዞች የጉዳይ ሁኔታ ያሳያል።
- /admin የቢሮ ፖርታል ነው፤ የጉዳይ ዝርዝር፣ ፍለጋ፣ ሁኔታ ማዘመን፣ ሰራተኛ መመደብና ማስታወሻ ይዟል።
- Admin API የCloudflare Access JWT ማረጋገጫ ይጠቀማል።
- Rate limiting፣ server-side validation፣ same-origin checks፣ no-store API responses እና የተገደበ client-visible timeline ተጨምረዋል።
- Amharic / English / Tigrinya፣ mobile layout፣ PWA install እና offline static shell ተጠብቀዋል።

አስፈላጊ የማስጀመሪያ ሂደት
1. Cloudflare D1 ውስጥ gebrru-law-office-db ይፍጠሩ።
2. wrangler.jsonc ውስጥ database_id ይሙሉ።
3. migrations/0001_initial.sql በRemote D1 ላይ ያስኬዱ።
4. Cloudflare Access በ/admin* እና /api/admin/* ላይ ያቀናብሩ፤ የቢሮ ኢሜይሎችን ብቻ ይፍቀዱ፣ MFA ያስገድዱ።
5. CF_ACCESS_TEAM_DOMAIN ን ያስተካክሉ፤ CF_ACCESS_AUD ን እንደ Worker secret ያስገቡ።
6. GitHub repository ውስጥ የፕሮጀክቱን ሙሉ ይዘት ያስገቡና Deploy ያድርጉ።
7. በሙከራ ዳታ የForm submit፣ confirmation reference፣ client tracking እና Access-protected admin update ይፈትሹ።

ሙሉ የደረጃ መመሪያ፣ የAPI ዝርዝርና የደህንነት ማስታወሻ SETUP-V10-AM.txt ውስጥ አለ።

ማስጠንቀቂያ
- D1 database_id እና Access secrets ከተዋቀሩ በፊት production አይጠቀሙ።
- የሚስጥር ሰነዶች፣ የመታወቂያ/ጤና/ልጆች መረጃ በአጠቃላይ ቅጹ አይቀበሉ። የsecure document vault አልተጨመረም።
- የRetention/Deletion ፖሊሲ፣ የBackup እና restore ሙከራ፣ የStaff role permissions እና የውጭ security review ከመጠቀም በፊት ያዘጋጁ።
- የPlay Store ማቅረብ TWA/AAB፣ Digital Asset Links፣ signing እና Play Console ሂደት ይፈልጋል። Apple App Store ደግሞ native wrapper እና App Review ይፈልጋል። PWA መሆኑ በራሱ የStore መቀበል ዋስትና አይደለም።
