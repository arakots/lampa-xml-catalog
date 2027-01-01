/*
 * Звук DTS — расширение для Lampa.
 * Телевизоры Samsung не умеют DTS, поэтому торренты с таким звуком идут без звука.
 * TorrServer сборки gst умеет отдавать тот же фильм со звуком AAC, но в Lampa это включается
 * сразу для всех торрентов. Расширение перед запуском узнаёт у TorrServer, какой в файле звук,
 * и включает преобразование только для DTS. Остальные фильмы идут напрямую, как обычно.
 */
(function () {
    'use strict';

    if (window.dts_sound_plugin) return;

    window.dts_sound_plugin = true;

    var VERSION = '1.0.0';
    var PARAM   = 'dts_sound_auto';
    var STORE   = 'dts_sound_known';

    var KEEP    = 300;        // о скольких файлах помнить, чтобы не спрашивать сервер снова
    var TIMEOUT = 40000;      // сколько ждать ответа о дорожках

    var server    = Lampa.Torserver;
    var native    = { stream: server.stream, drop: server.drop, gstWork: server.gstWork };
    var network   = new Lampa.Reguest();
    var film      = null;     // что запускаем: { data, convert, checked }
    var converted = {};       // раздачи, для которых на сервере работало преобразование
    var check     = 0;        // номер проверки: ответ отменённой не нужен

    function auto() {
        return Lampa.Storage.field(PARAM) !== false && server.gstExist();
    }

    /* ---------- Адреса ---------- */

    function directUrl(path, hash, id) {
        return server.url() + '/stream/' + encodeURIComponent(path.split('\\').pop().split('/').pop()) + '?link=' + hash + '&index=' + id + '&' +
            (Lampa.Storage.field('torrserver_preload') ? 'preload' : 'play');
    }

    function gstUrl(hash, id) {
        return server.url() + '/gst/' + encodeURIComponent(hash) + '/master.m3u8?index=' + id + '&audio=0';
    }

    // Преобразование работает только с MKV и WebM
    function suitable(path) {
        return /\.(mkv|webm)$/i.test(path || '');
    }

    function fromServer(data) {
        return data && data.torrent_hash && data.path && typeof data.id === 'number' && typeof data.url === 'string' && server.url() && data.url.indexOf(server.url()) === 0;
    }

    /* ---------- Память о файлах ---------- */

    function keyOf(data) {
        return data.torrent_hash + ':' + data.id;
    }

    function known(data) {
        var list = Lampa.Storage.get(STORE, '[]');

        for (var i = 0; i < list.length; i++) {
            if (list[i].key === keyOf(data)) return list[i].convert;
        }
    }

    function remember(data, convert) {
        var list = Lampa.Storage.get(STORE, '[]').filter(function (one) { return one.key !== keyOf(data); });

        list.unshift({ key: keyOf(data), convert: convert });

        Lampa.Storage.set(STORE, list.slice(0, KEEP));
    }

    /* ---------- Проверка звука ---------- */

    // Телевизор включает первую дорожку, по ней и решаем
    function firstIsDts(json) {
        var audio = (json && json.Tracks || []).filter(function (track) { return track.Type === 'audio'; })[0];

        // У DTS сервер оставляет CapsName пустым, название есть только в Codec
        return Boolean(audio) && /^audio\/x-dts/i.test(audio.CapsName || audio.Codec || '');
    }

    function probe(data, done) {
        var mine = ++check;

        function finish(convert) {
            if (mine !== check) return;

            check++;

            Lampa.Loading.stop();

            done(convert);
        }

        // Между сериями плеер уже закрыт, управление должно вернуться в список файлов
        if (/^player/.test(Lampa.Controller.enabled().name)) Lampa.Controller.toggle($('.modal').length ? 'modal' : 'content');

        Lampa.Loading.start(function () {
            check++;

            network.clear();

            Lampa.Loading.stop();
        }, 'Проверяю звук');

        network.clear();
        network.timeout(TIMEOUT);
        network.silent(server.url() + '/gst/' + encodeURIComponent(data.torrent_hash) + '/probe?index=' + data.id, function (json) {
            var convert = firstIsDts(json);

            remember(data, convert);

            finish(convert);
        }, function () {
            if (mine === check) Lampa.Noty.show('Не удалось проверить звук, фильм включён без преобразования');

            finish(false);
        }, false, { dataType: 'json' });
    }

    /* ---------- Запуск ---------- */

    function prepare(data, convert) {
        var url  = convert ? gstUrl(data.torrent_hash, data.id) : directUrl(data.path, data.torrent_hash, data.id);
        var list = data.playlist && data.playlist.length ? data.playlist : Lampa.PlayerPlaylist.get();

        // По адресу Lampa находит текущую серию в списке, поэтому он должен совпадать
        list.forEach(function (one) {
            if (one.torrent_hash === data.torrent_hash && one.id === data.id) one.url = url;
        });

        data.url = url;
        film     = { data: data, convert: convert, checked: false };

        if (convert) {
            converted[data.torrent_hash] = true;

            Lampa.Noty.show('Звук DTS: включено преобразование в стерео');
        }
    }

    function onCreate(e) {
        var data = e.data;

        // Повторный запуск после проверки
        if (film && film.checked && film.data === data) {
            film.checked = false;

            return;
        }

        film = null;
        check++;
        network.clear();

        if (!auto() || !fromServer(data)) return;

        var convert = suitable(data.path) ? known(data) : false;

        if (convert !== undefined) return prepare(data, convert);

        e.abort();

        probe(data, function (convert) {
            prepare(data, convert);

            film.checked = true;

            Lampa.Player.play(data);
        });
    }

    // Меню файла по удержанию OK: если расширение ошиблось, выбор можно поменять
    function onMenu(e) {
        if (e.type !== 'onlong' || !auto() || !fromServer(e.element) || !suitable(e.element.path)) return;

        [['Запустить с преобразованием звука', true], ['Запустить без преобразования звука', false]].forEach(function (one) {
            e.menu.push({
                title: one[0],
                onSelect: function () {
                    remember(e.element, one[1]);

                    Lampa.Controller.toggle('modal');

                    e.item.trigger('hover:enter');
                }
            });
        });
    }

    /* ---------- Подключение к Lampa ---------- */

    // Список файлов всегда получает прямые адреса, нужный подставляется при запуске
    server.stream = function (path, hash, id) {
        return auto() ? directUrl(path, hash, id) : native.stream(path, hash, id);
    };

    // Плеер спрашивает это, чтобы знать, откуда брать скорость и сколько ждать начала
    server.gstWork = function () {
        return auto() ? Boolean(film && film.convert) : native.gstWork();
    };

    server.drop = function (hash, success, fail) {
        if (!converted[hash]) return native.drop(hash, success, fail);

        delete converted[hash];

        new Lampa.Reguest().silent(server.url() + '/gst/remove?hash=' + encodeURIComponent(hash), success, fail, false, { dataType: 'text' });
    };

    Lampa.Player.listener.follow('create', onCreate);

    Lampa.Player.listener.follow('destroy', function () { film = null; });

    Lampa.Listener.follow('torrent_file', onMenu);

    /* ---------- Настройка ---------- */

    function showNative() {
        $('[data-component="server"], .settings__body').find('[data-name="torrserver_gts"]').toggleClass('hide', auto());
    }

    Lampa.SettingsApi.addParam({
        component: 'server',
        param: { name: PARAM, type: 'trigger', 'default': true },
        field: {
            name: 'Преобразовывать только DTS',
            description: 'Фильмы со звуком DTS пойдут через транскодирование в стерео, остальные напрямую. Нужен TorrServer сборки gst. Версия ' + VERSION
        },
        onChange: showNative,
        onRender: function (item) {
            setTimeout(function () {
                var row = $('.settings [data-name="torrserver_preload"]');

                if (row.length) item.insertAfter(row);

                showNative();
            }, 0);
        }
    });
})();
