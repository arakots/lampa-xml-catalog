/*
 * Журнал запуска — расширение для Lampa.
 * Показывает, на что ушло время при запуске: страница и основной файл Lampa, её внутренние шаги,
 * каждое расширение и главный экран. Ничего не ускоряет и сам никуда не отправляет:
 * для отправки показывает QR-код, а запись на GitHub создаёт пользователь со своего телефона.
 *
 * Время файлов, загруженных до расширений, берётся из записей браузера (Resource Timing),
 * внутренние шаги — из собственного журнала Lampa (Lampa.Console).
 */
(function () {
    'use strict';

    if (window.start_log_plugin) return;

    window.start_log_plugin = true;

    var VERSION   = '1.2.0';
    var NAME      = 'Журнал запуска';
    var COMPONENT = 'start_log';
    var STORE     = 'start_log_list';

    var ISSUES    = 'https://github.com/arakots/lampa-xml-catalog/issues/new';
    var LINK_MAX  = 1100;     // длиннее — QR-код слишком мелкий для камеры

    var KEEP      = 10;       // сколько запусков помнить
    var PAUSE     = 2500;     // таймер опоздал сильнее — страница стояла
    var FILES     = 6;        // сколько самых долгих файлов показывать
    var SLOW      = 3000;     // этап дольше этого считаем задержкой
    var MAIN_WAIT = 60000;    // сколько ждать главный экран
    var RECHECK   = 65000;    // Lampa ждёт ответа расширения минуту, после этого уточняем запись

    var ICON = '<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">' +
        '<circle cx="12" cy="13" r="8" stroke="currentColor" stroke-width="2"/><path d="M12 8v5l3 2M9 2h6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';

    // Почему этап бывает долгим
    var HINTS = {
        page:    'Телевизор долго открывал сайт Lampa: связь, роутер или сам сайт.',
        files:   'Долго загружались вспомогательные файлы Lampa: связь или сам сайт.',
        app:     'Долго загружался основной файл Lampa: связь телевизора или сам сайт. Расширения в это время ещё не работают.',
        run:     'Телевизор долго обрабатывал основной файл Lampa: не хватает скорости процессора или памяти. Помогает выключить телевизор из розетки на минуту.',
        base:    'Lampa долго открывала свои настройки и базу на телевизоре.',
        mirrors: 'Lampa долго искала рабочий сервер CUB: он недоступен или заблокирован.',
        prepare: 'Lampa долго получала список расширений и данные аккаунта с сервера CUB.',
        plugins: 'Lampa ждала расширения. Самое медленное или неотвечающее видно в списке ниже.',
        main:    'Lampa уже запустилась, но долго загружала главный экран.'
    };

    var origin = window.performance && performance.timing ? performance.timing.navigationStart : 0;
    var steps  = {};       // шаг Lampa -> время от начала запуска
    var record = null;
    var pauses = [];       // когда страница не работала: { at, time, hidden }, мс от начала запуска
    var hidden = document.hidden;

    // Таймер на секунду. Сработал намного позже — страница стояла: телевизор был занят или Lampa свёрнута
    function watchPauses() {
        var before = Date.now();

        document.addEventListener('visibilitychange', function () { if (document.hidden) hidden = true; });

        var timer = setInterval(function () {
            var now = Date.now();

            if (now - before > PAUSE) pauses.push({ at: Math.round(before - origin), time: now - before - 1000, hidden: hidden });

            before = now;
            hidden = document.hidden;

            if (record && now > record.date + RECHECK) clearInterval(timer);
        }, 1000);
    }

    // Простой счёт одинаковой длины: сколько мс он занимает на этом телевизоре
    function measureCpu() {
        var began = Date.now();
        var sum   = 0;

        for (var i = 0; i < 3000000; i++) sum = (sum * 31 + i) % 1000003;

        return sum < 0 ? 0 : Date.now() - began;
    }

    function seconds(ms) {
        return (ms / 1000).toFixed(1).replace('.', ',') + ' с';
    }

    // Адрес без параметров: в них бывают коды доступа
    function shortUrl(url) {
        return String(url).replace(/\[\s*key:[^\]]*\]/ig, '[key:***]').replace(/[?#].*$/, '').replace(/^https?:\/\/([^\/@]*@)?/i, '');
    }

    /* ---------- Сбор ---------- */

    function readSteps() {
        var list = [];

        try { list = Lampa.Console['export']().LoadingProgress || []; }
        catch (e) {}

        // Новые записи идут первыми, нужен самый ранний раз
        for (var i = list.length - 1; i >= 0; i--) {
            var words = list[i].message;
            var name  = words[1] === 'step:' ? 'step' + words[2] : words[2];

            if (steps.begin === undefined) steps.begin = list[i].time - origin;
            if (steps[name] === undefined) steps[name] = list[i].time - origin;
        }
    }

    function resources() {
        return window.performance && performance.getEntriesByType ? performance.getEntriesByType('resource') : [];
    }

    // Основной файл Lampa. Если первая попытка сорвалась, берём последнюю
    function appFile() {
        var found = null;

        resources().forEach(function (one) {
            if (/\/app(\.min)?\.js(\?|$)/.test(one.name) && one.startTime < (steps.begin || Infinity)) found = one;
        });

        return found;
    }

    function readPlugins() {
        var from  = steps.step4;
        var to    = steps['Launching the application'];
        var list  = [];
        var known = {};

        if (from === undefined) return list;

        resources().forEach(function (one) {
            if (one.initiatorType !== 'script' || one.startTime < from - 50) return;

            known[one.name] = true;

            // После запуска Lampa подгружает свои файлы, их здесь не показываем
            if (one.startTime < to && one.name.indexOf(location.origin + '/') !== 0) list.push({ url: shortUrl(one.name), time: Math.round(one.duration) });
        });

        // Расширение, которое ещё не ответило, в записях браузера не появляется
        var scripts = document.querySelectorAll('body > script[src]');

        for (var i = 0; i < scripts.length; i++) {
            var src = scripts[i].src;

            if (/[?&]reset=|^https?:\/\/\d+\.\d+\.\d+\.\d+/.test(src) && src.indexOf(location.origin + '/') !== 0 && !known[src]) list.push({ url: shortUrl(src), time: -1 });
        }

        return list.sort(function (a, b) {
            return (b.time < 0 ? Infinity : b.time) - (a.time < 0 ? Infinity : a.time) || 0;
        });
    }

    // Самые долгие файлы, кроме расширений: по ним видно, какой сервер держал запуск
    function readFiles(end, plugins) {
        var own = {};

        plugins.forEach(function (one) { own[one.url] = true; });

        return resources().filter(function (one) {
            return one.duration >= 1000 && one.startTime < end && !own[shortUrl(one.name)];
        }).sort(function (a, b) { return b.duration - a.duration; }).slice(0, FILES).map(function (one) {
            return { url: shortUrl(one.name), at: Math.round(one.startTime), time: Math.round(one.duration) };
        });
    }

    function collect(content) {
        var stages = [];
        var at     = 0;
        var app    = appFile();
        var timing = window.performance && performance.timing;

        // Этапы идут встык: если какого-то времени нет, оно попадёт в следующий этап
        function stage(key, name, end) {
            if (end === undefined || isNaN(end) || end < at) return;

            stages.push({ key: key, name: name, time: Math.round(end - at) });

            at = end;
        }

        if (timing && timing.responseEnd) stage('page', 'Открытие страницы Lampa', timing.responseEnd - origin);

        if (app) {
            stage('files', 'Вспомогательные файлы', app.startTime);
            stage('app', 'Основной файл Lampa', app.responseEnd);
        }

        stage('run', app ? 'Обработка основного файла' : 'Загрузка и обработка Lampa', steps.begin);
        stage('base', 'Настройки и база', steps.step2);
        stage('mirrors', 'Поиск сервера CUB', steps.step3);
        stage('prepare', 'Список расширений и аккаунт', steps.step4);
        stage('plugins', 'Загрузка расширений', steps['Show app']);
        stage('main', content ? 'Главный экран' : 'Главный экран (не дождались)', content || Date.now() - origin);

        var data = { date: record ? record.date : Date.now(), total: Math.round(at), stages: stages, plugins: readPlugins(), pauses: pauses, cpu: measureCpu() };

        data.files = readFiles(at, data.plugins);

        // Подробности есть, только если файл лежит на том же сайте, что и страница
        if (app && app.requestStart) {
            data.app = {
                connect: Math.round(app.requestStart - app.startTime),
                wait: Math.round(app.responseStart - app.requestStart),
                load: Math.round(app.responseEnd - app.responseStart),
                size: app.encodedBodySize || 0,
                cached: app.transferSize === 0 && app.encodedBodySize > 0
            };
        }

        return data;
    }

    function longest(data) {
        return data.stages.slice().sort(function (a, b) { return b.time - a.time; })[0];
    }

    function getList() {
        var list = Lampa.Storage.get(STORE, '[]');

        return Array.isArray(list) ? list : [];
    }

    function save(data) {
        var list = getList().filter(function (one) { return one.date !== data.date; });

        list.unshift(data);

        Lampa.Storage.set(STORE, list.slice(0, KEEP));
    }

    /* ---------- Показ ---------- */

    function longestText(data) {
        var top = longest(data);

        return 'Дольше всего: ' + top.name.charAt(0).toLowerCase() + top.name.slice(1) + ', ' + seconds(top.time);
    }

    function two(number) {
        return (number < 10 ? '0' : '') + number;
    }

    function dateText(time) {
        var date = new Date(time);

        return two(date.getDate()) + '.' + two(date.getMonth() + 1) + ' ' + two(date.getHours()) + ':' + two(date.getMinutes());
    }

    function line(name, time, max, slow) {
        var row = $('<div class="startlog__row"><div class="startlog__name"></div><div class="startlog__bar"><div></div></div><div class="startlog__time"></div></div>');

        row.toggleClass('startlog__row--slow', slow);
        row.find('.startlog__name').text(name);
        row.find('.startlog__bar>div').css('width', Math.max(1, Math.min(100, (time < 0 ? max : time) / max * 100)) + '%');
        row.find('.startlog__time').text(time < 0 ? 'нет ответа' : seconds(time));

        return row;
    }

    function note(text) {
        return $('<div class="startlog__note"></div>').text(text);
    }

    function show(data, back) {
        var body = $('<div class="startlog"></div>');
        var top  = longest(data);
        var max  = Math.max(1, top.time);

        body.append(note(top.time >= SLOW ? HINTS[top.key] : 'Заметной задержки нет.').addClass('startlog__note--main'));

        data.stages.forEach(function (one) {
            body.append(line(one.name, one.time, max, one.time >= SLOW));

            if (one.key === 'app' && data.app) {
                var app = data.app;

                body.append(note(app.cached ? 'Взят из памяти телевизора' :
                    'Соединение ' + seconds(app.connect) + ', ожидание ответа ' + seconds(app.wait) + ', скачивание ' + seconds(app.load) +
                    (app.size && app.load ? ', ' + (app.size * 8 / app.load / 1000).toFixed(1).replace('.', ',') + ' Мбит/с' : '')));
            }
        });

        (data.pauses || []).forEach(function (one) {
            body.append(note('На ' + seconds(one.at) + ' страница стояла ' + seconds(one.time) + (one.hidden ? ': Lampa была свёрнута' : ': телевизор был занят')));
        });

        if (data.files && data.files.length) {
            body.append('<div class="startlog__title">Самые долгие файлы</div>');

            data.files.forEach(function (one) { body.append(line(one.url, one.time, data.files[0].time, one.time >= SLOW)); });
        }

        if (data.plugins.length) {
            body.append('<div class="startlog__title">Расширения (загружаются одновременно)</div>');

            max = Math.max.apply(null, data.plugins.map(function (one) { return one.time; }).concat(1000));

            data.plugins.forEach(function (one) { body.append(line(one.url, one.time, max, one.time < 0 || one.time >= SLOW)); });
        }

        body.append(note('Отсчёт — с начала открытия страницы Lampa. Запуск самого приложения телевизором сюда не входит.'));

        Lampa.Modal.open({
            title: dateText(data.date) + ' — всего ' + seconds(data.total),
            html: body,
            size: 'large',
            onBack: function () {
                Lampa.Modal.close();
                back();
            }
        });
    }

    /* ---------- Отправка ---------- */

    // Запись на GitHub видят все, поэтому убираем то, что похоже на код доступа, и адреса домашней сети
    function publicUrl(url) {
        var parts = shortUrl(url).split('/');

        if (/key:|^portal:/i.test(url)) return 'portal::***';

        parts[0] = parts[0].replace(/^(10|127|192\.168|172\.(1[6-9]|2\d|3[01]))\.[\d.]+/, 'home-network');

        return parts.map(function (part, index) {
            var name = part.replace(/\.js$/i, '');

            return index && (name.length > 24 || name.length >= 8 && /\d/.test(name) && /^[a-z0-9_\-]+$/i.test(name) && !/^v?[\d.]+$/.test(name)) ? '***' : part;
        }).join('/');
    }

    function short(ms) {
        return ms < 0 ? 'no-answer' : (ms / 1000).toFixed(1);
    }

    // Латиницей: в ссылке каждая русская буква занимает шесть знаков
    function report(data, limit) {
        var agent = (navigator.userAgent.match(/Tizen [\d.]+|Web0S|Android [\d.]+/) || ['other'])[0] + ' ' + (navigator.userAgent.match(/Chrome\/\d+/) || [''])[0];
        var page  = String(Lampa.Storage.field('start_page') || '');
        var last  = Lampa.Storage.get('activity', 'false');
        var lines = [
            'start-log ' + VERSION + ', ' + new Date(data.date).toISOString().slice(0, 16) + 'Z',
            'total ' + short(data.total),
            data.stages.map(function (one) { return one.key + ' ' + short(one.time); }).join(', ')
        ];

        if (data.app) lines.push('app: connect ' + short(data.app.connect) + ', wait ' + short(data.app.wait) + ', load ' + short(data.app.load) + (data.app.cached ? ', cached' : ''));

        lines.push('runs: ' + getList().map(function (one) { return short(one.total); }).join(' '));
        lines.push('start page: ' + page + (page === 'last' && last && last.component ? ' ' + last.component : ''));
        lines.push(agent + ', cpu ' + data.cpu + ' ms');
        lines.push('pauses: ' + ((data.pauses || []).map(function (one) { return short(one.time) + '@' + short(one.at) + (one.hidden ? ' hidden' : ''); }).slice(0, 8).join(', ') || 'none'));

        (data.files || []).forEach(function (one) { lines.push('file ' + short(one.time) + '@' + short(one.at) + ' ' + publicUrl(one.url)); });

        lines.push('plugins: ' + data.plugins.length);

        data.plugins.slice(0, limit).forEach(function (one) { lines.push(short(one.time) + ' ' + publicUrl(one.url)); });

        return lines.join('\n');
    }

    function link(data) {
        var limit = data.plugins.length;
        var url;

        // Расширения идут от самого медленного, при нехватке места отбрасываем быстрые
        do {
            url = ISSUES + '?title=' + encodeURIComponent('Start log ' + short(data.total)) + '&body=' +
                encodeURIComponent(report(data, limit)).replace(/%20/g, '+').replace(/%2F/g, '/').replace(/%3A/g, ':').replace(/%2C/g, ',');
        } while (url.length > LINK_MAX && limit-- > 0);

        return url;
    }

    function send(data, back) {
        var body = $('<div class="startlog startlog--send"><div class="startlog__qr"></div><div class="startlog__side"></div></div>');
        var side = body.find('.startlog__side');
        var url  = link(data);

        try {
            // Уровень L вместо принятого в Lampa H: код крупнее, с экрана телевизора он читается без помех
            var qr = window.qrcode(0, 'L');

            qr.addData(url, 'Byte');
            qr.make();

            body.find('.startlog__qr').html(qr.createSvgTag({ cellSize: 4, margin: 16 }));
        }
        catch (e) { return Lampa.Noty.show('Не удалось показать QR-код'); }

        ['1. Наведите камеру телефона на код и откройте ссылку.',
            '2. Войдите в GitHub, если он попросит.',
            '3. Проверьте текст и нажмите Create или Submit.'].forEach(function (text) { side.append($('<div class="startlog__step"></div>').text(text)); });

        side.append(note('Запись увидят все. В ней время этапов и адреса расширений без параметров, домашние адреса и коды скрыты.'));

        Lampa.Modal.open({
            title: 'Отправить запуск ' + dateText(data.date),
            html: body,
            size: 'large',
            onBack: function () {
                Lampa.Modal.close();
                back();
            }
        });
    }

    function open(action) {
        var from = Lampa.Controller.enabled().name;
        var list = getList();

        function back() { Lampa.Controller.toggle(from); }

        if (!list.length) return Lampa.Noty.show('Записей пока нет. Журнал появится после загрузки главного экрана');

        Lampa.Select.show({
            title: NAME,
            items: list.map(function (one) {
                return { title: dateText(one.date) + ' — ' + seconds(one.total), subtitle: longestText(one), record: one };
            }),
            onBack: back,
            onSelect: function (choice) { action(choice.record, back); }
        });
    }

    /* ---------- Запуск ---------- */

    var CSS =
        '.startlog{font-size:1.2em;line-height:1.35;padding-bottom:1em}' +
        '.startlog__row{display:-webkit-box;display:-webkit-flex;display:flex;-webkit-align-items:center;align-items:center;padding:.3em 0}' +
        '.startlog__name{width:46%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
        '.startlog__bar{width:36%;height:.7em;border-radius:.35em;background:rgba(255,255,255,.1);overflow:hidden}' +
        '.startlog__bar>div{height:100%;border-radius:.35em;background:#6fa8ff}' +
        '.startlog__time{width:18%;text-align:right;white-space:nowrap}' +
        '.startlog__row--slow .startlog__bar>div{background:#ff7a59}' +
        '.startlog__row--slow .startlog__time{color:#ff9d84;font-weight:600}' +
        '.startlog__note{opacity:.6;font-size:.9em;padding-bottom:.4em}' +
        '.startlog__note--main{opacity:1;font-size:1.1em;padding-bottom:.8em}' +
        '.startlog--send{display:-webkit-box;display:-webkit-flex;display:flex;-webkit-align-items:center;align-items:center}' +
        '.startlog__qr{width:24em;height:24em;-webkit-flex-shrink:0;flex-shrink:0;background:#fff;border-radius:.5em;overflow:hidden}' +
        '.startlog__qr svg{display:block;width:100%;height:100%}' +
        '.startlog__side{-webkit-flex:1;flex:1;min-width:0;padding-left:1.5em}' +
        '.startlog__step{padding-bottom:.8em}' +
        '@media screen and (max-width:767px){.startlog--send{display:block}.startlog__qr{width:100%;height:auto}.startlog__side{padding:1em 0 0}}' +
        '.startlog__title{margin-top:1em;padding-bottom:.2em;font-weight:600}';

    // Главный экран готов, когда у открытого экрана пропала крутилка загрузки
    function waitMain(started) {
        var active = document.querySelector('.activity--active');
        var ready  = active && !active.classList.contains('activity--load') && !document.querySelector('.welcome');

        if (!ready && Date.now() - started < MAIN_WAIT) return setTimeout(function () { waitMain(started); }, 100);

        var content = ready ? Date.now() - origin : 0;

        readSteps();

        record = collect(content);

        save(record);

        Lampa.Noty.show('Запуск: ' + seconds(record.total) + '. ' + longestText(record), { time: 8000 });

        // К этому времени известно, ответили ли медленные расширения
        setTimeout(function () {
            record.plugins = readPlugins();

            save(record);
        }, Math.max(0, RECHECK - (Date.now() - started)));
    }

    function init() {
        $('head').append($('<style></style>').text(CSS));

        waitMain(Date.now());
    }

    if (!origin) return;

    watchPauses();

    readSteps();

    Lampa.SettingsApi.addComponent({ component: COMPONENT, name: NAME, icon: ICON });

    Lampa.SettingsApi.addParam({
        component: COMPONENT,
        param: { name: 'start_log_open', type: 'button' },
        field: { name: 'Показать запуски', description: 'Последние ' + KEEP + ' запусков: на что ушло время. Версия ' + VERSION },
        onChange: function () { open(show); }
    });

    Lampa.SettingsApi.addParam({
        component: COMPONENT,
        param: { name: 'start_log_send', type: 'button' },
        field: { name: 'Отправить запуск на GitHub', description: 'Покажет QR-код. Отправляете вы сами, со своего телефона' },
        onChange: function () { open(send); }
    });

    if (window.appready) init();
    else {
        Lampa.Listener.follow('app', function (e) {
            if (e.type === 'ready') init();
        });
    }
})();
