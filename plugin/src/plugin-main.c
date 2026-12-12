/*
Danmaku - Twitch chat flowing across the screen, for OBS Studio
Copyright (C) 2026 YuiFutao

This program is free software; you can redistribute it and/or modify
it under the terms of the GNU General Public License as published by
the Free Software Foundation; either version 2 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
GNU General Public License for more details.

You should have received a copy of the GNU General Public License along
with this program. If not, see <https://www.gnu.org/licenses/>
*/

/* A thin wrapper: the "Danmaku" source shows OBS's own properties UI and drives a private browser
   source that loads data/overlay/index.html. All the chat logic lives in that HTML/JS.
   The page is opened through http://absolute/ so it shares storage (the Twitch login) with
   the same page added by hand as a browser source. */

#include <obs-module.h>
#include <util/dstr.h>
#include <util/platform.h>
#include <util/bmem.h>
#include <plugin-support.h>
#include <stdio.h>
#include <string.h>
#ifdef _WIN32
#include <windows.h>
#include <winhttp.h>
#include <shellapi.h>
#endif

OBS_DECLARE_MODULE()
OBS_MODULE_USE_DEFAULT_LOCALE(PLUGIN_NAME, "en-US")

#define T(s) obs_module_text(s)

/* Same list as DEFAULT_IGNORE in overlay/js/settings.js. Shown in the field so users can edit it. */
/* Same Client ID and scope as overlay/js/twitch.js. */
#define TWITCH_CLIENT_ID "f85o0189qmvgo3qavmmxuk411uscmh"
#define TWITCH_ACTIVATE_URL "https://www.twitch.tv/activate"

#define DEFAULT_IGNORE "nightbot, streamelements, streamlabs, moobot, fossabot, wizebot, sery_bot"

struct danmaku {
	obs_source_t *source;
	obs_source_t *browser;
	char *logout_nonce; /* sent once with the next URL, then cleared */
};

/* Percent-encode everything except unreserved characters (UTF-8 safe). */
static void url_encode(struct dstr *out, const char *s)
{
	static const char hex[] = "0123456789ABCDEF";
	for (const unsigned char *p = (const unsigned char *)s; *p; p++) {
		unsigned char c = *p;
		if ((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-' || c == '_' ||
		    c == '.' || c == '~') {
			dstr_catf(out, "%c", c);
		} else {
			dstr_catf(out, "%%%c%c", hex[c >> 4], hex[c & 15]);
		}
	}
}

static void add_param(struct dstr *q, const char *key, const char *value)
{
	dstr_cat(q, q->len ? "&" : "?");
	dstr_cat(q, key);
	dstr_cat(q, "=");
	url_encode(q, value);
}

static void add_int(struct dstr *q, const char *key, long long v)
{
	char buf[32];
	snprintf(buf, sizeof(buf), "%lld", v);
	add_param(q, key, buf);
}

static void add_double(struct dstr *q, const char *key, double v)
{
	char buf[32];
	snprintf(buf, sizeof(buf), "%.2f", v);
	add_param(q, key, buf);
}

static void add_bool(struct dstr *q, const char *key, bool v)
{
	add_param(q, key, v ? "1" : "0");
}

/* OBS colours are 0xAABBGGRR. */
static void add_colour(struct dstr *q, const char *key, long long c)
{
	char buf[8];
	snprintf(buf, sizeof(buf), "%02x%02x%02x", (unsigned)(c & 0xff), (unsigned)((c >> 8) & 0xff),
		 (unsigned)((c >> 16) & 0xff));
	add_param(q, key, buf);
}

static int font_weight(obs_data_t *font)
{
	const char *style = obs_data_get_string(font, "style");
	long long flags = obs_data_get_int(font, "flags");
	if (style && (strstr(style, "Black") || strstr(style, "Heavy")))
		return 900;
	if ((flags & OBS_FONT_BOLD) || (style && strstr(style, "Bold")))
		return 700;
	if (style && (strstr(style, "Light") || strstr(style, "Thin")))
		return 300;
	return 400;
}

/* http://absolute/<absolute path to data/overlay/index.html>?<settings> */
static char *build_url(struct danmaku *d, obs_data_t *s)
{
	char *rel = obs_module_file("overlay/index.html");
	if (!rel) {
		obs_log(LOG_ERROR, "overlay/index.html not found in the plugin data folder");
		return NULL;
	}
	char *abs = os_get_abs_path_ptr(rel);
	bfree(rel);
	if (!abs)
		return NULL;

	struct dstr url = {0};
	dstr_copy(&url, "http://absolute/");
	for (char *p = abs; *p; p++) {
		if (*p == '\\')
			*p = '/';
	}
	/* Keep "/" and ":" readable in the path; encode spaces and non-ASCII. */
	for (const unsigned char *p = (const unsigned char *)abs; *p; p++) {
		if (*p == '/' || *p == ':') {
			dstr_catf(&url, "%c", *p);
		} else {
			char one[2] = {(char)*p, 0};
			url_encode(&url, one);
		}
	}
	bfree(abs);

	struct dstr q = {0};
	add_param(&q, "service", obs_data_get_string(s, "service"));
	add_param(&q, "youtubeurl", obs_data_get_string(s, "youtubeurl"));
	const char *channel = obs_data_get_string(s, "channel");
	if (channel && *channel)
		add_param(&q, "channel", channel);
	add_int(&q, "speed", obs_data_get_int(s, "speed"));
	obs_data_t *font = obs_data_get_obj(s, "font");
	if (font) {
		const char *face = obs_data_get_string(font, "face");
		if (face && *face)
			add_param(&q, "font", face);
		add_int(&q, "size", obs_data_get_int(font, "size"));
		add_int(&q, "weight", font_weight(font));
		obs_data_release(font);
	}
	add_double(&q, "emote", obs_data_get_double(s, "emote"));
	add_colour(&q, "color", obs_data_get_int(s, "color"));
	add_int(&q, "outline", obs_data_get_int(s, "outline"));
	add_double(&q, "opacity", (double)obs_data_get_int(s, "opacity") / 100.0);
	add_bool(&q, "name", obs_data_get_bool(s, "name"));
	add_bool(&q, "usercolor", obs_data_get_bool(s, "usercolor"));
	add_int(&q, "top", obs_data_get_int(s, "top"));
	add_int(&q, "bottom", obs_data_get_int(s, "bottom"));
	add_int(&q, "max", obs_data_get_int(s, "max"));
	add_int(&q, "maxlen", obs_data_get_int(s, "maxlen"));
	add_bool(&q, "commands", obs_data_get_bool(s, "commands"));
	add_bool(&q, "thirdparty", obs_data_get_bool(s, "thirdparty"));
	add_bool(&q, "status", obs_data_get_bool(s, "status"));
	add_bool(&q, "demo", obs_data_get_bool(s, "demo"));
	/* Always sent: an empty field means nobody is hidden. */
	add_param(&q, "ignore", obs_data_get_string(s, "ignore"));
	if (d->logout_nonce) {
		add_param(&q, "logout", d->logout_nonce);
		bfree(d->logout_nonce);
		d->logout_nonce = NULL;
	}

	dstr_cat_dstr(&url, &q);
	dstr_free(&q);
	return url.array;
}

static void apply_to_browser(struct danmaku *d, obs_data_t *s)
{
	char *url = build_url(d, s);
	if (!url)
		return;
	obs_data_t *bs = obs_data_create();
	obs_data_set_bool(bs, "is_local_file", false);
	obs_data_set_string(bs, "url", url);
	obs_data_set_int(bs, "width", obs_data_get_int(s, "width"));
	obs_data_set_int(bs, "height", obs_data_get_int(s, "height"));
	obs_data_set_string(bs, "css", "body { background-color: rgba(0, 0, 0, 0); margin: 0px auto; overflow: hidden; }");
	obs_data_set_bool(bs, "shutdown", false);
	obs_data_set_bool(bs, "restart_when_active", false);

	if (!d->browser) {
		d->browser = obs_source_create_private("browser_source", "Danmaku browser", bs);
		if (d->browser)
			obs_source_add_active_child(d->source, d->browser);
		else
			obs_log(LOG_ERROR, "could not create the browser source (is obs-browser available?)");
	} else {
		obs_data_t *cur = obs_source_get_settings(d->browser);
		/* Only push changes, so an unrelated update does not reload the page. */
		bool changed = strcmp(obs_data_get_string(cur, "url"), url) != 0 ||
			       obs_data_get_int(cur, "width") != obs_data_get_int(bs, "width") ||
			       obs_data_get_int(cur, "height") != obs_data_get_int(bs, "height");
		obs_data_release(cur);
		if (changed)
			obs_source_update(d->browser, bs);
	}
	obs_data_release(bs);
	bfree(url);
}

static const char *danmaku_name(void *unused)
{
	UNUSED_PARAMETER(unused);
	return T("Danmaku");
}

/* Older versions had "ignoreadd" (names added to the built-in bot list). Move them into "ignore",
   which now holds the whole list including the bots. */
static void migrate_settings(obs_data_t *s)
{
	if (!obs_data_has_user_value(s, "ignoreadd"))
		return;
	const char *add = obs_data_get_string(s, "ignoreadd");
	if (!obs_data_has_user_value(s, "ignore") && add && *add) {
		struct dstr all = {0};
		dstr_printf(&all, "%s, %s", DEFAULT_IGNORE, add);
		obs_data_set_string(s, "ignore", all.array);
		dstr_free(&all);
	}
	obs_data_erase(s, "ignoreadd");
}

static void danmaku_update(void *data, obs_data_t *settings)
{
	migrate_settings(settings);
	apply_to_browser(data, settings);
}

static void *danmaku_create(obs_data_t *settings, obs_source_t *source)
{
	struct danmaku *d = bzalloc(sizeof(*d));
	d->source = source;
	migrate_settings(settings);
	apply_to_browser(d, settings);
	return d;
}

static void danmaku_destroy(void *data)
{
	struct danmaku *d = data;
	if (d->browser) {
		obs_source_remove_active_child(d->source, d->browser);
		obs_source_release(d->browser);
	}
	bfree(d->logout_nonce);
	bfree(d);
}

static uint32_t danmaku_width(void *data)
{
	struct danmaku *d = data;
	return d->browser ? obs_source_get_width(d->browser) : 0;
}

static uint32_t danmaku_height(void *data)
{
	struct danmaku *d = data;
	return d->browser ? obs_source_get_height(d->browser) : 0;
}

static void danmaku_render(void *data, gs_effect_t *effect)
{
	UNUSED_PARAMETER(effect);
	struct danmaku *d = data;
	if (d->browser)
		obs_source_video_render(d->browser);
}

static void danmaku_enum(void *data, obs_source_enum_proc_t cb, void *param)
{
	struct danmaku *d = data;
	if (d->browser)
		cb(d->source, d->browser, param);
}

/* Forward mouse input so "Interact" works (e.g. to scroll or click inside the page). */
static void danmaku_mouse_click(void *data, const struct obs_mouse_event *e, int32_t type, bool up, uint32_t count)
{
	struct danmaku *d = data;
	if (d->browser)
		obs_source_send_mouse_click(d->browser, e, type, up, count);
}

static void danmaku_mouse_move(void *data, const struct obs_mouse_event *e, bool leave)
{
	struct danmaku *d = data;
	if (d->browser)
		obs_source_send_mouse_move(d->browser, e, leave);
}

static void danmaku_mouse_wheel(void *data, const struct obs_mouse_event *e, int x, int y)
{
	struct danmaku *d = data;
	if (d->browser)
		obs_source_send_mouse_wheel(d->browser, e, x, y);
}

static bool press_browser_button(struct danmaku *d, const char *name)
{
	if (!d->browser)
		return false;
	obs_properties_t *props = obs_source_properties(d->browser);
	obs_property_t *button = props ? obs_properties_get(props, name) : NULL;
	if (button)
		obs_property_button_clicked(button, d->browser);
	obs_properties_destroy(props);
	return false;
}

/* ---------- "Open the Twitch login page" ----------
   The login itself runs in the overlay page. To open the browser with the code already filled in,
   the plugin asks Twitch for the code, hands Twitch's reply to the page (obs-browser's
   javascript_event, received as the "danmakuLogin" event), and opens the code's URL. */

static void open_in_browser(const char *url)
{
#ifdef _WIN32
	wchar_t *w = NULL;
	if (os_utf8_to_wcs_ptr(url, 0, &w) && w) {
		ShellExecuteW(NULL, L"open", w, NULL, NULL, SW_SHOWNORMAL);
		bfree(w);
	}
#else
	UNUSED_PARAMETER(url);
#endif
}

#ifdef _WIN32
/* POST https://id.twitch.tv/oauth2/device. Returns the JSON body (bfree it) or NULL. */
static char *request_device_code(void)
{
	char *result = NULL;
	HINTERNET session = WinHttpOpen(L"Danmaku", WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, WINHTTP_NO_PROXY_NAME,
					WINHTTP_NO_PROXY_BYPASS, 0);
	HINTERNET connect = session ? WinHttpConnect(session, L"id.twitch.tv", INTERNET_DEFAULT_HTTPS_PORT, 0) : NULL;
	HINTERNET request = connect ? WinHttpOpenRequest(connect, L"POST", L"/oauth2/device", NULL, WINHTTP_NO_REFERER,
							 WINHTTP_DEFAULT_ACCEPT_TYPES, WINHTTP_FLAG_SECURE)
				    : NULL;
	if (!request)
		goto done;
	WinHttpSetTimeouts(request, 10000, 10000, 10000, 10000);

	static const char body[] = "client_id=" TWITCH_CLIENT_ID "&scopes=user%3Aread%3Achat";
	DWORD len = (DWORD)(sizeof(body) - 1);
	if (!WinHttpSendRequest(request, L"Content-Type: application/x-www-form-urlencoded\r\n", (DWORD)-1L,
				(LPVOID)body, len, len, 0) ||
	    !WinHttpReceiveResponse(request, NULL))
		goto done;

	DWORD status = 0, size = sizeof(status);
	WinHttpQueryHeaders(request, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER, WINHTTP_HEADER_NAME_BY_INDEX,
			    &status, &size, WINHTTP_NO_HEADER_INDEX);

	struct dstr text = {0};
	char buf[4096];
	DWORD got = 0;
	while (WinHttpReadData(request, buf, sizeof(buf), &got) && got > 0 && text.len < 65536)
		dstr_ncat(&text, buf, got);
	if (status == 200 && text.len) {
		result = text.array;
	} else {
		obs_log(LOG_WARNING, "Twitch login code request failed (HTTP %lu)", (unsigned long)status);
		dstr_free(&text);
	}

done:
	if (request)
		WinHttpCloseHandle(request);
	if (connect)
		WinHttpCloseHandle(connect);
	if (session)
		WinHttpCloseHandle(session);
	return result;
}

/* The last code from Twitch is reused until it is about to expire, so pressing the button again
   does not change the code on screen. Logging out forgets it. Shared by all Danmaku sources,
   which also share one Twitch login. */
static SRWLOCK code_lock = SRWLOCK_INIT;
static char *code_json = NULL;
static uint64_t code_until_ns = 0;

static void forget_code(void)
{
	AcquireSRWLockExclusive(&code_lock);
	bfree(code_json);
	code_json = NULL;
	code_until_ns = 0;
	ReleaseSRWLockExclusive(&code_lock);
}

/* Returns a device code reply (bfree it) or NULL: the remembered one while it is still valid,
   otherwise a new one from Twitch. */
static char *get_device_code(void)
{
	char *json = NULL;
	AcquireSRWLockExclusive(&code_lock);
	if (code_json && os_gettime_ns() < code_until_ns)
		json = bstrdup(code_json);
	ReleaseSRWLockExclusive(&code_lock);
	if (json)
		return json;

	json = request_device_code();
	obs_data_t *data = json ? obs_data_create_from_json(json) : NULL;
	long long expires = data ? obs_data_get_int(data, "expires_in") : 0;
	obs_data_release(data);
	if (expires > 120) {
		/* Stop reusing it 1 minute early, so the streamer has time to approve it. */
		AcquireSRWLockExclusive(&code_lock);
		bfree(code_json);
		code_json = bstrdup(json);
		code_until_ns = os_gettime_ns() + (uint64_t)(expires - 60) * 1000000000ULL;
		ReleaseSRWLockExclusive(&code_lock);
	}
	return json;
}

static DWORD WINAPI activate_thread(LPVOID param)
{
	obs_weak_source_t *weak = param;
	const char *url = TWITCH_ACTIVATE_URL;
	char *json = get_device_code();
	obs_data_t *data = json ? obs_data_create_from_json(json) : NULL;
	const char *uri = data ? obs_data_get_string(data, "verification_uri") : "";
	const char *user_code = data ? obs_data_get_string(data, "user_code") : "";

	obs_source_t *browser = weak ? obs_weak_source_get_source(weak) : NULL;
	if (browser && *user_code && strncmp(uri, TWITCH_ACTIVATE_URL, strlen(TWITCH_ACTIVATE_URL)) == 0) {
		calldata_t cd = {0};
		calldata_set_string(&cd, "eventName", "danmakuLogin");
		calldata_set_string(&cd, "jsonString", json);
		proc_handler_call(obs_source_get_proc_handler(browser), "javascript_event", &cd);
		calldata_free(&cd);
		url = uri; /* contains the code, like the QR code */
	}
	/* Without a code (no network, or the page is not there yet), still open the page to type it. */
	open_in_browser(url);

	obs_source_release(browser);
	obs_data_release(data);
	bfree(json);
	obs_weak_source_release(weak);
	return 0;
}
#endif

static bool open_activate_clicked(obs_properties_t *props, obs_property_t *p, void *data)
{
	UNUSED_PARAMETER(props);
	UNUSED_PARAMETER(p);
	struct danmaku *d = data;
	obs_data_t *settings = d ? obs_source_get_settings(d->source) : NULL;
	bool youtube = settings && strcmp(obs_data_get_string(settings, "service"), "youtube") == 0;
	obs_data_release(settings);
	if (youtube) {
		if (d && d->browser) {
			calldata_t cd = {0};
			calldata_set_string(&cd, "eventName", "danmakuYouTubeLogin");
			calldata_set_string(&cd, "jsonString", "{}");
			proc_handler_call(obs_source_get_proc_handler(d->browser), "javascript_event", &cd);
			calldata_free(&cd);
		}
		open_in_browser("https://www.google.com/device");
		return false;
	}
#ifdef _WIN32
	obs_weak_source_t *weak = d && d->browser ? obs_source_get_weak_source(d->browser) : NULL;
	HANDLE thread = CreateThread(NULL, 0, activate_thread, weak, 0, NULL);
	if (thread) {
		CloseHandle(thread);
	} else {
		obs_weak_source_release(weak);
		open_in_browser(TWITCH_ACTIVATE_URL);
	}
#else
	UNUSED_PARAMETER(d);
	open_in_browser(TWITCH_ACTIVATE_URL);
#endif
	return false;
}

/* The login page is only for the login mode; with a channel set, the overlay does not log in. */
static bool channel_modified(obs_properties_t *props, obs_property_t *p, obs_data_t *s)
{
	UNUSED_PARAMETER(p);
	const char *channel = obs_data_get_string(s, "channel");
	bool youtube = strcmp(obs_data_get_string(s, "service"), "youtube") == 0;
	obs_property_set_enabled(obs_properties_get(props, "activate"), youtube || !(channel && *channel));
	obs_property_set_description(obs_properties_get(props, "activate"), T(youtube ? "OpenYouTube" : "OpenActivate"));
	obs_property_set_long_description(obs_properties_get(props, "activate"), T(youtube ? "OpenYouTube.Help" : "OpenActivate.Help"));
	obs_property_set_description(obs_properties_get(props, "logout"), T(youtube ? "LogoutYouTube" : "Logout"));
	obs_property_set_visible(obs_properties_get(props, "channel"), !youtube);
	obs_property_set_visible(obs_properties_get(props, "youtubeurl"), youtube);
	obs_property_set_visible(obs_properties_get(props, "thirdparty"), !youtube);
	obs_property_set_visible(obs_properties_get(props, "usercolor"), !youtube);
	obs_property_set_long_description(obs_properties_get(props, "ignore"), T(youtube ? "IgnoreYouTube.Help" : "Ignore.Help"));
	return true;
}

static bool reload_clicked(obs_properties_t *props, obs_property_t *p, void *data)
{
	UNUSED_PARAMETER(props);
	UNUSED_PARAMETER(p);
	return press_browser_button(data, "refreshnocache");
}

static bool logout_clicked(obs_properties_t *props, obs_property_t *p, void *data)
{
	UNUSED_PARAMETER(props);
	UNUSED_PARAMETER(p);
	struct danmaku *d = data;
	char nonce[32];
	snprintf(nonce, sizeof(nonce), "%llu", (unsigned long long)os_gettime_ns());
	bfree(d->logout_nonce);
	d->logout_nonce = bstrdup(nonce);
#ifdef _WIN32
	forget_code(); /* the next login gets a new code */
#endif
	obs_data_t *s = obs_source_get_settings(d->source);
	apply_to_browser(d, s);
	obs_data_release(s);
	return false;
}

static bool name_modified(obs_properties_t *props, obs_property_t *p, obs_data_t *s)
{
	UNUSED_PARAMETER(p);
	obs_property_set_enabled(obs_properties_get(props, "usercolor"), obs_data_get_bool(s, "name"));
	return true;
}

static obs_properties_t *danmaku_properties(void *data)
{
	UNUSED_PARAMETER(data);
	obs_properties_t *props = obs_properties_create();
	obs_property_t *p;
	p = obs_properties_add_list(props, "service", T("Service"), OBS_COMBO_TYPE_LIST, OBS_COMBO_FORMAT_STRING);
	obs_property_list_add_string(p, "Twitch", "twitch");
	obs_property_list_add_string(p, "YouTube", "youtube");
	obs_property_set_modified_callback(p, channel_modified);
	p = obs_properties_add_text(props, "youtubeurl", T("YouTubeURL"), OBS_TEXT_DEFAULT);
	obs_property_set_long_description(p, T("YouTubeURL.Help"));

	p = obs_properties_add_button2(props, "activate", T("OpenActivate"), open_activate_clicked, data);
	obs_property_set_long_description(p, T("OpenActivate.Help"));

	obs_properties_t *look = obs_properties_create();
	p = obs_properties_add_int_slider(look, "speed", T("Speed"), 1, 100, 1);
	obs_property_set_long_description(p, T("Speed.Help"));
	obs_properties_add_font(look, "font", T("Font"));
	obs_properties_add_color(look, "color", T("Color"));
	obs_properties_add_int_slider(look, "outline", T("Outline"), 0, 20, 1);
	obs_properties_add_float_slider(look, "emote", T("EmoteScale"), 0.5, 4.0, 0.1);
	p = obs_properties_add_int_slider(look, "opacity", T("Opacity"), 0, 100, 1);
	obs_property_int_set_suffix(p, "%");
	obs_properties_add_group(props, "look", T("Group.Look"), OBS_GROUP_NORMAL, look);

	obs_properties_t *chat = obs_properties_create();
	/* Plain check boxes. The colour option only matters when names are shown, so its label starts
	   with "└" and it is greyed out while names are off. */
	p = obs_properties_add_bool(chat, "name", T("ShowName"));
	obs_property_set_modified_callback(p, name_modified);
	obs_properties_add_bool(chat, "usercolor", T("UserColor"));
	obs_properties_add_bool(chat, "thirdparty", T("ThirdParty"));
	obs_properties_add_bool(chat, "commands", T("Commands"));
	p = obs_properties_add_text(chat, "ignore", T("Ignore"), OBS_TEXT_DEFAULT);
	obs_property_set_long_description(p, T("Ignore.Help"));
	obs_properties_add_int(chat, "max", T("Max"), 1, 500, 1);
	obs_properties_add_int(chat, "maxlen", T("MaxLen"), 1, 500, 1);
	obs_properties_add_group(props, "chat", T("Group.Chat"), OBS_GROUP_NORMAL, chat);

	obs_properties_t *area = obs_properties_create();
	obs_properties_add_int(area, "width", T("Width"), 1, 8192, 1);
	obs_properties_add_int(area, "height", T("Height"), 1, 8192, 1);
	p = obs_properties_add_int(area, "top", T("Top"), 0, 4000, 1);
	obs_property_int_set_suffix(p, " px");
	p = obs_properties_add_int(area, "bottom", T("Bottom"), 0, 4000, 1);
	obs_property_int_set_suffix(p, " px");
	obs_properties_add_group(props, "area", T("Group.Area"), OBS_GROUP_NORMAL, area);

	obs_properties_t *other = obs_properties_create();
	obs_properties_add_bool(other, "status", T("Status"));
	obs_properties_add_bool(other, "demo", T("Demo"));
	obs_properties_add_button2(other, "reload", T("Reload"), reload_clicked, data);
	p = obs_properties_add_button2(other, "logout", T("Logout"), logout_clicked, data);
	obs_property_set_long_description(p, T("Logout.Help"));
	/* Login is the recommended way; reading a channel without login is the simpler fallback. */
	p = obs_properties_add_text(other, "channel", T("Channel"), OBS_TEXT_DEFAULT);
	obs_property_set_long_description(p, T("Channel.Help"));
	obs_property_set_modified_callback(p, channel_modified);
	obs_properties_add_group(props, "other", T("Group.Other"), OBS_GROUP_NORMAL, other);

	return props;
}

/* Defaults match overlay/js/settings.js. */
static void danmaku_defaults(obs_data_t *s)
{
	obs_data_set_default_string(s, "service", "twitch");
	obs_data_set_default_string(s, "youtubeurl", "");
	obs_data_set_default_string(s, "channel", "");
	obs_data_set_default_int(s, "speed", 10);
	obs_data_t *font = obs_data_create();
	obs_data_set_string(font, "face", "Yu Gothic UI");
	obs_data_set_string(font, "style", "Bold");
	obs_data_set_int(font, "size", 48);
	obs_data_set_int(font, "flags", OBS_FONT_BOLD);
	obs_data_set_default_obj(s, "font", font);
	obs_data_release(font);
	obs_data_set_default_int(s, "color", 0xFFFFFFFF);
	obs_data_set_default_int(s, "outline", 3);
	obs_data_set_default_double(s, "emote", 1.3);
	obs_data_set_default_int(s, "opacity", 100);
	obs_data_set_default_bool(s, "name", false);
	obs_data_set_default_bool(s, "usercolor", false);
	obs_data_set_default_bool(s, "thirdparty", false);
	obs_data_set_default_bool(s, "commands", false);
	obs_data_set_default_string(s, "ignore", DEFAULT_IGNORE);
	obs_data_set_default_int(s, "max", 80);
	obs_data_set_default_int(s, "maxlen", 120);
	obs_data_set_default_int(s, "width", 1920);
	obs_data_set_default_int(s, "height", 1080);
	obs_data_set_default_int(s, "top", 0);
	obs_data_set_default_int(s, "bottom", 0);
	obs_data_set_default_bool(s, "status", true);
	obs_data_set_default_bool(s, "demo", false);
}

static struct obs_source_info danmaku_source = {
	.id = "danmaku_source",
	.type = OBS_SOURCE_TYPE_INPUT,
	.output_flags = OBS_SOURCE_VIDEO | OBS_SOURCE_CUSTOM_DRAW | OBS_SOURCE_INTERACTION | OBS_SOURCE_DO_NOT_DUPLICATE |
			OBS_SOURCE_SRGB,
	.icon_type = OBS_ICON_TYPE_BROWSER,
	.get_name = danmaku_name,
	.create = danmaku_create,
	.destroy = danmaku_destroy,
	.update = danmaku_update,
	.get_defaults = danmaku_defaults,
	.get_properties = danmaku_properties,
	.get_width = danmaku_width,
	.get_height = danmaku_height,
	.video_render = danmaku_render,
	.enum_active_sources = danmaku_enum,
	.enum_all_sources = danmaku_enum,
	.mouse_click = danmaku_mouse_click,
	.mouse_move = danmaku_mouse_move,
	.mouse_wheel = danmaku_mouse_wheel,
};

bool obs_module_load(void)
{
	obs_register_source(&danmaku_source);
	obs_log(LOG_INFO, "plugin loaded (version %s)", PLUGIN_VERSION);
	return true;
}

void obs_module_unload(void)
{
#ifdef _WIN32
	forget_code();
#endif
}

const char *obs_module_name(void)
{
	return "Danmaku";
}

const char *obs_module_description(void)
{
	return T("Description");
}
