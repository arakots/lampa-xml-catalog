/*
 * Журнал запуска — расширение для Lampa.
 * Показывает, на что ушло время при запуске: страница и основной файл Lampa, её внутренние шаги,
 * каждое расширение и главный экран. Ничего не ускоряет и никуда не отправляет.
 *
 * Время файлов, загруженных до расширений, берётся из записей браузера (Resource Timing),
 * внутренние шаги — из собственного журнала Lampa (Lampa.Console).
 */
(function () {
    'use strict';

    if (window.start_log_plugin) return;

    window.start_log_plugin = true;

    var VERSION   = '1.0.0';
    var NAME      = 'Журнал запуска';
    var COMPONENT = 'start_log';
    var STORE     = 'start_log_list';

    var KEEP      = 10;       // сколько запусков помнить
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

    function seconds(ms) {
        return (ms / 1000).toFixed(1).replace('.', ',') + ' с';
    }

    // Адрес без параметров: в них бывают коды доступа
    function shortUrl(url) {
        return String(url).replace(/[?#].*$/, '').replace(/^https?:\/\/([^\/@]*@)?/i, '');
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

        var data = { date: record ? record.date : Date.now(), total: Math.round(at), stages: stages, plugins: readPlugins() };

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

    function open() {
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
            onSelect: function (choice) { show(choice.record, back); }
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

    readSteps();

    Lampa.SettingsApi.addComponent({ component: COMPONENT, name: NAME, icon: ICON });

    Lampa.SettingsApi.addParam({
        component: COMPONENT,
        param: { name: 'start_log_open', type: 'button' },
        field: { name: 'Показать запуски', description: 'Последние ' + KEEP + ' запусков: на что ушло время. Версия ' + VERSION },
        onChange: open
    });

    if (window.appready) init();
    else {
        Lampa.Listener.follow('app', function (e) {
            if (e.type === 'ready') init();
        });
    }
})();
