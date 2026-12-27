package io.github.oskarrrrrrrrr.nestedtracker;

import android.content.Context;
import android.content.SharedPreferences;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** The goals the web page last sent, rolled forward to today. The widget and the reminder both read them from here. */
final class Habits {
    static final class Habit {
        String name, count, times, unit;
        int streak;
        boolean met;
    }

    final List<Habit> list = new ArrayList<>();
    String reminder = "";
    boolean light;

    static SharedPreferences prefs(Context c) { return c.getSharedPreferences("app", Context.MODE_PRIVATE); }

    static Habits load(Context c) { return read(prefs(c).getString("habits", "{}"), LocalDate.now()); }

    static Habits read(String json, LocalDate day) {
        Habits h = new Habits();
        try {
            JSONObject o = new JSONObject(json);
            h.reminder = o.optString("reminder", "");
            h.light = o.optBoolean("light");
            JSONArray a = o.optJSONArray("habits");
            for (int i = 0; a != null && i < a.length(); i++) {
                JSONObject x = a.getJSONObject(i);
                Habit t = new Habit();
                t.name = x.getString("name");
                t.count = x.getString("count");
                t.times = x.getString("times");
                t.unit = x.getString("unit");
                t.streak = x.getInt("streak");
                t.met = x.getBoolean("met");
                // A new day or week has started since the app was last open: the count restarts,
                // and the streak only lives on if the last period reached its goal.
                if (day.isAfter(LocalDate.parse(x.getString("until")))) {
                    if (!t.met || day.isAfter(LocalDate.parse(x.getString("next")))) t.streak = 0;
                    t.count = "0";
                    t.met = false;
                }
                h.list.add(t);
            }
        } catch (JSONException | java.time.format.DateTimeParseException e) {
            h.list.clear();
        }
        return h;
    }
}
