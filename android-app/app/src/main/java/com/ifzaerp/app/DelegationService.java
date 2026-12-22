package com.ifzaerp.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.os.Build;

public class DelegationService extends
        com.google.androidbrowserhelper.trusted.DelegationService {

    // নিজের "জরুরি" নোটিফিকেশন চ্যানেল: স্ক্রিনে ভেসে ওঠে, শব্দ ও কাঁপুনি দেয়, লক স্ক্রিনে দেখায়।
    // (Chrome-এর দেওয়া সাধারণ চ্যানেলটা "মাঝারি" গুরুত্বের, তাই স্ক্রিন জ্বলত না।)
    private static final String CHANNEL_ID = "ifza_alerts_high";

    @Override
    public void onCreate() {
        super.onCreate();
        ensureChannel();
    }

    private NotificationChannel ensureChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return null;
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm == null) return null;
        NotificationChannel ch = nm.getNotificationChannel(CHANNEL_ID);
        if (ch == null) {
            ch = new NotificationChannel(CHANNEL_ID, "মেসেজ ও অর্ডার", NotificationManager.IMPORTANCE_HIGH);
            ch.setDescription("নতুন মেসেজ, অর্ডার আর কালেকশনের খবর");
            ch.enableVibration(true);
            ch.setVibrationPattern(new long[]{0, 400, 150, 400, 150, 400});
            ch.enableLights(true);
            ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            ch.setShowBadge(true);
            ch.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION),
                    new AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                            .build());
            nm.createNotificationChannel(ch);
        }
        return ch;
    }

    @Override
    public boolean onNotifyNotificationWithChannel(String platformTag, int platformId,
                                                   Notification notification, String channelName) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                NotificationManager nm = getSystemService(NotificationManager.class);
                NotificationChannel ch = ensureChannel();
                if (nm == null || ch == null) return super.onNotifyNotificationWithChannel(platformTag, platformId, notification, channelName);
                if (!nm.areNotificationsEnabled() || ch.getImportance() == NotificationManager.IMPORTANCE_NONE) return false;
                Notification n = Notification.Builder.recoverBuilder(this, notification)
                        .setChannelId(CHANNEL_ID)
                        .setCategory(Notification.CATEGORY_MESSAGE)
                        .setVisibility(Notification.VISIBILITY_PUBLIC)
                        .build();
                nm.notify(platformTag, platformId, n);
                return true;
            } catch (Throwable t) {
                return super.onNotifyNotificationWithChannel(platformTag, platformId, notification, channelName);
            }
        }
        return super.onNotifyNotificationWithChannel(platformTag, platformId, notification, channelName);
    }
}
