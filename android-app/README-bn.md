# IFZA ERP Android অ্যাপ

এটা www.ifzaerp.com সাইটটাকেই অ্যাপ হিসেবে খোলে (Trusted Web Activity, Chrome দিয়ে চলে)।
সাইটে যা বদলায়, অ্যাপেও সাথে সাথে তা আসে; অ্যাপ আবার বানাতে হয় না।

- প্যাকেজ: com.ifzaerp.app, Android 7.0 বা নতুন ফোন লাগে।
- নোটিফিকেশন সাইটের Web Push দিয়েই আসে (অ্যাপের ভিতর Chrome-এর মাধ্যমে)।
- Chrome না থাকলে অ্যাপ নিজের WebView-এ খোলে (তখন ফোনের উপরের নোটিফিকেশন আসে না)।

## নতুন সংস্করণ বানানো
1. `app/build.gradle`-এ versionCode এক বাড়ান (versionName-ও বদলান), main বা android-app শাখায় push করুন।
2. GitHub Actions "Android APK" সই ছাড়া APK বানিয়ে `android-apk-out` শাখায় রাখে (সাথে apksigner.jar)।
3. সই করার চাবি এই পাবলিক রিপোতে নেই; আছে মালিকের Claude প্রজেক্ট ফাইলে (ifza-android-app/signing)।
   সই: `java -jar apksigner.jar sign --ks ifza-release.keystore --ks-key-alias ifza --ks-pass env:P --key-pass env:P --out IFZA-ERP.apk app-release-unsigned.apk`
4. সই করা ফাইলটা `public/ifza-erp.apk` নামে রাখুন। একই চাবি দিয়ে সই না করলে পুরনো অ্যাপের উপর আপডেট বসবে না।
5. চাবি বদলালে `public/.well-known/assetlinks.json`-এর SHA-256 আঙুলছাপও বদলাতে হবে, নাহলে অ্যাপের উপরে ঠিকানার দাগ দেখাবে।
