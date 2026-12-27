package io.github.oskarrrrrrrrr.nestedtracker;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import java.time.LocalTime;
import java.time.ZonedDateTime;

/** One notification a day, at the time set as "reminder" in Settings, and only when a goal is still open. */
public class Reminder extends BroadcastReceiver {
    static final String RING = "remind", CHANNEL = "habits";

    @Override public void onReceive(Context c, Intent i) {
        if (RING.equals(i.getAction())) show(c);
        HabitWidget.refresh(c);
        schedule(c);                                    // also after a restart, an update or a clock change
    }

    static void schedule(Context c) {
        AlarmManager m = c.getSystemService(AlarmManager.class);
        PendingIntent p = PendingIntent.getBroadcast(c, 2, new Intent(c, Reminder.class).setAction(RING), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        String at = Habits.load(c).reminder;
        if (at.isEmpty()) { m.cancel(p); return; }
        LocalTime t;
        try { t = LocalTime.parse(at); } catch (java.time.format.DateTimeParseException e) { m.cancel(p); return; }
        ZonedDateTime now = ZonedDateTime.now(), next = now.with(t);
        if (!next.isAfter(now)) next = now.plusDays(1).with(t);
        m.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next.toInstant().toEpochMilli(), p);
    }

    static void show(Context c) {
        StringBuilder left = new StringBuilder();
        int n = 0;
        for (Habits.Habit h : Habits.load(c).list) if (!h.met) { n++; left.append(left.length() > 0 ? "\n" : "").append(h.name).append("  ").append(h.count).append('/').append(h.times); }
        if (n == 0) return;
        NotificationManager m = c.getSystemService(NotificationManager.class);
        m.createNotificationChannel(new NotificationChannel(CHANNEL, "Habit reminder", NotificationManager.IMPORTANCE_DEFAULT));
        m.notify(1, new Notification.Builder(c, CHANNEL).setSmallIcon(R.drawable.ic_note)
            .setContentTitle(n == 1 ? "1 habit still open" : n + " habits still open").setContentText(left.toString().replace("\n", ", "))
            .setStyle(new Notification.BigTextStyle().bigText(left)).setContentIntent(HabitWidget.open(c)).setAutoCancel(true).build());
    }
}
