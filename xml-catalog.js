/*
 * XML Каталог — плагин для Lampa.
 * Открывает XML-плейлисты формата ForkPlayer (<items><channel>...</channel></items>):
 * папки, списки фильмов, сезоны и серии, поиск. Понимает и медиатеки VPortal (portal::[key:...]http://...).
 *
 * Код намеренно на ES5: плагин не проходит сборку, а браузеры старых ТВ не знают ES6.
 */
(function () {
    'use strict';

    if (window.plugin_xml_catalog) return;
    window.plugin_xml_catalog = true;

    var VERSION   = '1.8.5';
    var NAME      = 'XML Каталог';
    var COMPONENT = 'xml_catalog';
    var STORE     = 'xml_catalog_sources';
    var FAVORITES = 'xml_catalog_favorites';
    var HISTORY   = 'xml_catalog_history';
    var QUALITY   = 'xml_catalog_quality2';
    var SEEN      = 'xml_catalog_seen';

    var CHUNK      = 36;              // сколько карточек дорисовывать за раз
    var CACHE_SIZE = 6;               // сколько разобранных списков держать в памяти
    var CACHE_LIFE = 10 * 60 * 1000;
    var NEWS_DAYS    = 30;            // за сколько дней показывать новые фильмы
    var NEWS_LIFE    = 30 * 60 * 1000;
    var NEWS_PARTS   = 3;             // сколько частей длинного раздела новинок читать
    var NEWS_SPAN    = 3000;          // насколько номер фильма в медиатеке может отставать от самого нового
    var SEEN_SIZE    = 3000;          // о скольких фильмах помнить, когда они появились
    var RECENT_WAIT  = 3000;          // сколько поиск ждёт свежие фильмы медиатеки
    var DIRECT_WAIT  = 6000;          // сколько ждать конечный адрес фильма из медиатеки
    var HISTORY_SIZE = 40;            // сколько начатых фильмов и сериалов помнить
    var HISTORY_SHOW = 7;             // сколько показывать на первом экране: один ряд постеров
    var QUALITY_SIZE = 1000;          // для скольких видео помнить битрейт
    var WATCHED      = 90;            // с этого процента считаем просмотренным, как и сама Lampa
    var RESTORE_WAIT = 12000;         // сколько ждать, пока телевизор вернёт видео после своего меню
    var KEEP_PLAYING = 5 * 60 * 1000; // сколько фильм идёт под меню телевизора, потом отпускаем плеер
    var FROZEN_WAIT  = 10000;         // не сдвинулся за это время после меню — открываем заново
    var REOPEN_TIME  = 40000;         // ошибка в это время после меню считается вызванной меню
    var SPEED_BYTES  = 12 * 1024 * 1024; // проверка скорости: сколько скачать
    var SPEED_TIME   = 8000;          // и сколько времени на это потратить
    var TIMEOUT    = 40000;           // большие списки весят несколько мегабайт

    var ICON = '<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">' +
        '<path d="M3 6.5A2.5 2.5 0 0 1 5.5 4H9l2.2 2.5h7.3A2.5 2.5 0 0 1 21 9v8.5a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5v-11Z" stroke="currentColor" stroke-width="2"/>' +
        '<path d="M10 10.5v5l4.5-2.5-4.5-2.5Z" fill="currentColor"/></svg>';

    var SORTS = [
        { title: 'Как в источнике', sort: '' },
        { title: 'Сначала новые', sort: 'year' },
        { title: 'По рейтингу', sort: 'rating' },
        { title: 'По названию', sort: 'title' }
    ];

    var VIEW_PARAM = 'xml_catalog_view';

    var VIEWS = {
        grid: 'Постеры',
        big: 'Крупные постеры',
        list: 'Список и описание'
    };

    function currentView() {
        var view = Lampa.Storage.field(VIEW_PARAM);

        return VIEWS[view] ? view : 'grid';
    }

    /* ---------- Конец видео ---------- */

    var END_PARAM = 'xml_catalog_end';

    var ENDS = {
        series: 'Следующая серия, после фильма — стоп',
        next: 'Следующий фильм или серия',
        repeat: 'Повторять то же видео'
    };

    function afterEnd() {
        var end = Lampa.Storage.field(END_PARAM);

        return ENDS[end] ? end : 'series';
    }

    /* ---------- Фон ---------- */

    var COLOR_PARAM = 'xml_catalog_color';

    var COLORS = {
        blue: 'Синий',
        navy: 'Тёмно-синий',
        teal: 'Бирюзовый',
        green: 'Зелёный',
        purple: 'Фиолетовый',
        red: 'Бордовый',
        brown: 'Коричневый',
        gray: 'Серый',
        black: 'Чёрный',
        lampa: 'Как в Lampa'
    };

    // Верх и низ градиента. Цвета тёмные, чтобы белый текст хорошо читался
    var GRADIENTS = {
        blue: ['#1a4fa0', '#0a1f4d'],
        navy: ['#14264d', '#070d1f'],
        teal: ['#11646b', '#06282d'],
        green: ['#1f6138', '#0a2414'],
        purple: ['#51318c', '#1b0f3a'],
        red: ['#7a1f33', '#2b0913'],
        brown: ['#5f4026', '#22150b'],
        gray: ['#474c55', '#1a1c20'],
        black: ['#000000', '#000000']
    };

    var backdrop = $('<div class="xmlcat-backdrop"></div>');

    function currentColor() {
        var color = Lampa.Storage.field(COLOR_PARAM);

        return COLORS[color] ? color : 'blue';
    }

    function paintBackdrop(color) {
        var pair = GRADIENTS[color || currentColor()];

        backdrop.toggleClass('xmlcat-backdrop--on', !!pair);

        if (pair) {
            // Сплошной цвет — запасной вариант, если градиент не поддерживается
            backdrop.css('background-color', pair[1]);
            backdrop.css('background-image', 'linear-gradient(to bottom, ' + pair[0] + ', ' + pair[1] + ')');
        }
    }

    function initBackdrop() {
        // Рядом с собственным фоном Lampa: плеер лежит выше них обоих, видео это не закрывает
        $('#app .background').eq(0).after(backdrop);

        // Цвет только на экранах плагина, остальная Lampa не меняется
        Lampa.Listener.follow('activity', function (e) {
            if (e.type === 'start') backdrop.toggleClass('xmlcat-backdrop--here', e.component === COMPONENT);
        });

        Lampa.Storage.listener.follow('change', function (e) {
            if (e.name === COLOR_PARAM) paintBackdrop();
        });

        paintBackdrop();
    }

    /* ---------- Ссылки ---------- */

    function trim(str) {
        return String(str === undefined || str === null ? '' : str).replace(/^\s+|\s+$/g, '');
    }

    // Абсолютный http(s)-адрес или пустая строка
    function resolveUrl(url, base) {
        url = trim(url);

        if (!url) return '';

        if (!/^[a-z][a-z0-9+.\-]*:/i.test(url)) {
            var root = (base || '').match(/^(https?:)\/\/[^\/?#]+/i);

            if (!root) return '';

            if (url.indexOf('//') === 0) url = root[1] + url;
            else if (url.charAt(0) === '/') url = root[0] + url;
            else {
                var path = base.replace(/[?#].*$/, '');

                url = (path.length > root[0].length ? path.replace(/[^\/]*$/, '') : root[0] + '/') + url;
            }
        }

        return /^https?:\/\//i.test(url) ? url : '';
    }

    // Со страницы https браузер не пускает на http, поэтому там переходим на https.
    // Адреса в домашней сети не трогаем: сертификата у них обычно нет.
    function playable(url) {
        if (window.location.protocol !== 'https:') return url;
        if (/^http:\/\/(\d{1,3}(\.\d{1,3}){3}|localhost)(:|\/|$)/i.test(url)) return url;

        return url.replace(/^http:/i, 'https:');
    }

    function withSearch(url, query) {
        var portal = readPortal(url);

        if (portal) {
            // Место для запроса портал отмечает сам: {USERINPUT}
            for (var name in portal.request) {
                if (typeof portal.request[name] === 'string') portal.request[name] = portal.request[name].split('{USERINPUT}').join(query);
            }

            return portalUrl(portal.base, portal.request);
        }

        return url + (url.indexOf('?') >= 0 ? '&' : '?') + 'search=' + encodeURIComponent(query);
    }

    // Метка просмотра не должна зависеть от токена в параметрах ссылки
    function viewHash(url) {
        var portal = readPortal(url);

        // У папок портала адрес один на всех, отличается только запрос. Ключ в метку не входит
        if (portal) {
            var parts = Object.keys(portal.request).filter(function (name) { return name !== 'key'; }).sort().map(function (name) {
                return name + '=' + portal.request[name];
            });

            return Lampa.Utils.hash('xml_catalog' + portal.base.replace(/^https?:/i, '') + parts.join('&'));
        }

        return Lampa.Utils.hash('xml_catalog' + url.replace(/^https?:/i, '').replace(/[?#].*$/, ''));
    }

    /* ---------- Медиатеки VPortal ---------- */

    /*
     * Портал отвечает на POST-запросы к одному адресу. Чтобы папки портала вели себя как обычные
     * (кэш, избранное, «Продолжить просмотр»), запрос хранится в самой ссылке после #portal=
     */
    var PORTAL_MARK = '#portal=';

    function portalUrl(base, request) {
        return base + PORTAL_MARK + encodeURIComponent(JSON.stringify(request));
    }

    function readPortal(url) {
        var at = String(url || '').indexOf(PORTAL_MARK);

        if (at < 0) return null;

        try { return { base: url.slice(0, at), request: JSON.parse(decodeURIComponent(url.slice(at + PORTAL_MARK.length))) }; }
        catch (e) { return null; }
    }

    // Ссылка из кабинета: portal::[key:КЛЮЧ]http://адрес
    function portalLink(text) {
        var parts = trim(text).match(/^portal::\s*\[\s*key:\s*([^\]]+?)\s*\]\s*(\S+)$/i);

        if (!parts) return '';

        var base = resolveUrl(/^https?:\/\//i.test(parts[2]) ? parts[2] : 'http://' + parts[2]).replace(/#.*$/, '');

        // Без косой черты в конце сервер отвечает переадресацией, а POST её не всегда переживает
        if (base && base.indexOf('?') < 0 && !/\/$/.test(base)) base += '/';

        return base ? portalUrl(base, { key: parts[1] }) : '';
    }

    function parsePortal(text, portal) {
        var data;

        try { data = JSON.parse(text); }
        catch (e) { return null; }

        if (!data) return null;

        // Одиночный фильм приходит без списка
        var list = Array.isArray(data.items) ? data.items : data.url && data.type === 'stream' ? [data] : null;

        if (!list) return null;

        // Ключ всегда свой, из ссылки пользователя
        function link(request) {
            var full = {};

            for (var name in request) full[name] = request[name];

            full.key = portal.request.key;

            return portalUrl(portal.base, full);
        }

        var result = { title: trim(data.title), items: [] };
        var next   = null;
        var count  = 0;

        list.forEach(function (one) {
            if (!one) return;
            if (one.type === 'next') { next = one.request; return; }

            count++;

            var stream = one.type === 'stream' ? resolveUrl(one.url, portal.base) : '';

            if (!stream && !one.request) return;

            var image = resolveUrl(one.img || one.imglr, portal.base);

            result.items.push({
                title: htmlText(trim(one.title)) || 'Без названия',
                image: /^https?:\/\/none$/i.test(image) ? '' : image,
                descr: '',
                stream: stream,
                folder: stream ? '' : link(one.request),
                search: false,
                adult: false,
                order: parseInt(one.fid || one.request && one.request.fid, 10) || 0,
                details: {
                    name: htmlText(trim(one.title)) || 'Без названия',
                    year: one.year ? String(one.year) : '',
                    rating: 0,
                    duration: one.duration ? one.duration + ' мин.' : '',
                    genre: '', country: '', director: '', cast: '',
                    text: htmlText(trim(one.description))
                }
            });
        });

        // Список приходит частями. Запрос следующей части — текущий с другим offset
        var offset = (parseInt(portal.request.offset, 10) || 0) + count;
        var total  = parseInt(data.count, 10) || 0;
        var more   = {};

        for (var name in portal.request) more[name] = portal.request[name];

        if (count && total && portal.request.cmd) {
            if (offset < total) {
                more.offset = offset;
                result.more = link(more);
            }
        }
        else if (count && next) {
            for (var field in next) more[field] = next[field];

            result.more = link(more);
        }

        // Та же часть ещё раз — признак сервера, который не понял запрос
        if (result.more === portalUrl(portal.base, portal.request)) result.more = '';

        result.total = total;

        var search = data.controls && data.controls.search && data.controls.search.request;

        if (search) result.items.unshift({ title: 'Поиск', image: '', descr: '', stream: '', folder: link(search), search: true, adult: false });

        return result;
    }

    /* ---------- Разбор XML ---------- */

    function childText(node, name) {
        for (var i = 0; i < node.childNodes.length; i++) {
            var child = node.childNodes[i];

            if (child.nodeType === 1 && child.nodeName.toLowerCase() === name) return trim(child.textContent);
        }

        return '';
    }

    function readXml(text) {
        var doc = new DOMParser().parseFromString(text, 'text/xml');

        return doc && doc.documentElement && !doc.getElementsByTagName('parsererror').length ? doc : null;
    }

    function parsePlaylist(text, base) {
        text = trim(String(text).replace(/^\uFEFF/, ''));

        // Частая ошибка в таких плейлистах — голый & вне CDATA. Чиним и пробуем ещё раз
        var doc = readXml(text) || readXml(text.replace(/<!\[CDATA\[[\s\S]*?\]\]>|&(?!#?\w+;)/g, function (part) {
            return part === '&' ? '&amp;' : part;
        }));

        if (!doc || doc.documentElement.nodeName.toLowerCase() !== 'items') return null;

        var result = { title: childText(doc.documentElement, 'playlist_name'), items: [] };
        var nodes  = doc.getElementsByTagName('channel');

        for (var i = 0; i < nodes.length; i++) {
            var node   = nodes[i];
            var stream = resolveUrl(childText(node, 'stream_url'), base);
            var folder = resolveUrl(childText(node, 'playlist_url'), base);

            if (!stream && !folder) continue;

            var item = {
                title: htmlText(childText(node, 'title')) || 'Без названия',
                image: resolveUrl(childText(node, 'logo_30x30') || childText(node, 'logo'), base),
                descr: childText(node, 'description'),
                stream: stream,
                folder: stream ? '' : folder,
                search: !!childText(node, 'search_on'),
                adult: childText(node, 'adult') === '1'
            };

            // Иконки папок — не постеры
            if (/\/(folder|dir|search|next|prev)[^\/]*\.(png|svg|gif)$/i.test(item.image)) item.image = '';

            result.items.push(item);
        }

        var next = resolveUrl(childText(doc.documentElement, 'next_page_url'), base);

        if (next) result.items.push({ title: 'Следующая страница', image: '', descr: '', stream: '', folder: next });

        return result;
    }

    /* ---------- Описание фильма ---------- */

    // Текст без разметки. DOMParser не выполняет скрипты и не грузит картинки
    function htmlText(html) {
        if (!/[<&]/.test(html)) return trim(html);

        var doc = new DOMParser().parseFromString(html, 'text/html');

        return trim((doc.body ? doc.body.textContent : '').replace(/\s+/g, ' '));
    }

    function details(item) {
        if (item.details) return item.details;

        var fields = {};
        var html   = item.descr || '';
        var find   = /<b>\s*([^<:]+?)\s*:?\s*<\/b>\s*:?([\s\S]*?)(?=<b>|<br|<\/?p\b|<hr|<\/table|$)/gi;
        var match;

        while ((match = find.exec(html))) {
            var value = htmlText(match[2]);

            if (value && value !== 'мин.') fields[htmlText(match[1]).toLowerCase()] = value;
        }

        // У папки без описания число в скобках — количество, даже если похоже на год: «Сериалы (2014)»
        var plain = !item.stream && (!html || html === 'open');
        var year  = plain ? '' : (item.title.match(/\(((?:19|20)\d\d)\)\s*$/) || [])[1] || fields['год'] || '';
        var text = fields['описание'] || '';

        // Описание в незнакомом формате показываем целиком
        if (!text && !Object.keys(fields).length && html !== 'open') {
            text = htmlText(html.replace(/<h\d[\s\S]*?<\/h\d>/gi, ' '));
        }

        item.details = {
            name: plain ? item.title : item.title.replace(/\s*\((?:19|20)\d\d\)\s*$/, ''),
            year: year,
            rating: parseFloat(fields['рейтинг кинопоиска'] || fields['рейтинг'] || fields['рейтинг imdb']) || 0,
            duration: fields['продолжительность'] || '',
            genre: (fields['жанр'] || '').replace(/\s*,\s*/g, ', '),
            country: fields['страна'] || '',
            director: fields['режиссер'] || fields['режиссёр'] || '',
            cast: fields['в ролях'] || '',
            text: text
        };

        return item.details;
    }

    /* ---------- Загрузка ---------- */

    var cache = [];
    var list_time = 0;    // за сколько пришёл последний список, мс: показываем в проверке скорости

    // part — часть длинного списка: в кэш её не кладём, она станет частью целого
    function load(network, url, success, fail, part) {
        for (var i = 0; i < cache.length; i++) {
            if (cache[i].url === url && Date.now() - cache[i].time < CACHE_LIFE) return success(cache[i].data);
        }

        network.timeout(TIMEOUT);

        var portal = readPortal(url);
        var began  = Date.now();
        var body   = false;
        var params = { dataType: 'text' };

        if (portal) {
            var request = { app: 'lampa' };

            for (var name in portal.request) request[name] = portal.request[name];

            body = JSON.stringify(request);
            params.headers = { 'Content-Type': 'application/json' };
        }

        network.native(playable(portal ? portal.base : url), function (text) {
            list_time = Date.now() - began;

            var data = portal ? parsePortal(text, portal) : parsePlaylist(text, url);

            if (!data) return fail(portal ? 'Сервер ответил, но это не медиатека VPortal' : 'Ссылка открылась, но это не XML-плейлист');

            // Пустой ответ и поиск не запоминаем, чтобы повтор всегда шёл на сервер
            if (data.items.length && !part) {
                cache = cache.filter(function (one) { return one.url !== url; });
                cache.push({ url: url, time: Date.now(), data: data });

                if (cache.length > CACHE_SIZE) cache.shift();
            }

            success(data);
        }, function (xhr) {
            var status = xhr && xhr.status;

            fail(status ? 'Сервер ответил ошибкой ' + status : 'Нет ответа от сервера. Проверьте ссылку и интернет');
        }, body, params);
    }

    /* ---------- Поиск в медиатеке VPortal ---------- */

    /*
     * Сервер ищет строку буквально: «матрица революция» без двоеточия, «звездах» без «ё» и год в запросе
     * дают пустой ответ. А из фильмов с одинаковым названием он показывает один, обычно не новый.
     * Поэтому спрашиваем ещё и по самому длинному куску слова, отбираем сами и добавляем свежие фильмы.
     */
    function plainText(text) {
        return String(text).toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9]+/g, ' ').replace(/^ | $/g, '');
    }

    // Что ещё спросить у сервера кроме самого запроса; '' — нечего
    function searchPiece(query) {
        var text  = query.toLowerCase();
        var piece = text.split(/[^a-zа-я0-9]+|[её]/).sort(function (a, b) { return b.length - a.length; })[0] || '';

        // Слово слишком короткое, например «лед»: пробуем другую букву
        if (piece.length < 3) piece = text.indexOf('ё') >= 0 ? text.replace(/ё/g, 'е') : text.replace('е', 'ё');

        return piece === text ? '' : piece;
    }

    var recent_films = null;    // { key, time, items }

    // Начало каждого раздела с фильмами. Возвращает массив, который пополняется, пока не вызван done
    function recentFilms(network, portal, done) {
        var key   = portal.base + portal.request.key;
        var items = [];
        var left  = 1;

        if (recent_films && recent_films.key === key && Date.now() - recent_films.time < NEWS_LIFE) {
            setTimeout(done, 0);

            return recent_films.items;
        }

        function finish() {
            if (--left) return;
            if (items.length) recent_films = { key: key, time: Date.now(), items: items };

            done();
        }

        function read(url, parts) {
            load(network, url, function (data) {
                data.items.forEach(function (item) { if (item.stream) items.push(item); });

                if (data.more && parts > 1) read(data.more, parts - 1);
                else finish();
            }, finish, true);
        }

        load(network, portalUrl(portal.base, { key: portal.request.key }), function (root) {
            root.items.filter(isFilms).forEach(function (section) {
                left++;
                read(section.folder, NEWS_PARTS);
            });

            finish();
        }, finish, true);

        return items;
    }

    // Как load, но для поиска в медиатеке спрашивает несколько раз и складывает ответы
    function loadSearch(network, url, success, fail) {
        var portal = readPortal(url);

        if (!portal || portal.request.cmd !== 'search') return load(network, url, success, fail);

        var query  = trim(portal.request.query).replace(/\s+/g, ' ');
        var words  = plainText(query).split(' ');
        var piece  = searchPiece(query);
        var exact  = [];
        var wide   = [];
        var error  = '';
        var left   = piece ? 2 : 1;
        var ended  = false;
        var fresh  = false;
        var recent = [];

        function fits(item) {
            var text = ' ' + plainText(details(item).name + ' ' + details(item).year) + ' ';

            // Число — только целиком, иначе «2» найдётся в любом годе
            return words.every(function (word) { return text.indexOf(/^\d+$/.test(word) ? ' ' + word + ' ' : word) >= 0; });
        }

        function finish() {
            if (ended) return;

            ended = true;

            var keys  = {};
            var items = exact.concat(wide.concat(recent).filter(fits)).filter(function (item) {
                var key = favoriteKey(item);

                return keys[key] ? false : keys[key] = true;
            });

            if (!items.length && error) return fail(error);

            // Сначала точное название, среди одинаковых — новые
            function rank(item) { return plainText(details(item).name) === words.join(' ') ? parseInt(details(item).year, 10) || 1 : 0; }

            success({
                title: '',
                items: items.map(function (item, index) { return { item: item, rank: rank(item), index: index }; }).sort(function (a, b) {
                    return b.rank - a.rank || a.index - b.index;
                }).map(function (one) { return one.item; })
            });
        }

        function answered() {
            if (--left) return;
            if (fresh) finish();
            else setTimeout(finish, RECENT_WAIT);
        }

        function probe(text, add) {
            load(network, portalUrl(portal.base, { cmd: 'search', query: text, key: portal.request.key }), function (data) {
                add(data.items);
                answered();
            }, function (reason) {
                error = reason;
                answered();
            }, true);
        }

        probe(query, function (items) { exact = items; });

        if (piece) probe(piece, function (items) { wide = items; });

        recent = recentFilms(network, portal, function () {
            fresh = true;

            if (!left) finish();
        });
    }

    /* ---------- Источники ---------- */

    function getSources() {
        var list = Lampa.Storage.get(STORE, '[]');

        return Array.isArray(list) ? list : [];
    }

    function setSources(list) {
        Lampa.Storage.set(STORE, list);
    }

    /* ---------- Избранное ---------- */

    function getFavorites() {
        var list = Lampa.Storage.get(FAVORITES, '[]');

        return Array.isArray(list) ? list : [];
    }

    function favoriteKey(item) {
        return viewHash(item.stream || item.folder);
    }

    function isFavorite(item) {
        var key = favoriteKey(item);

        return getFavorites().some(function (one) { return favoriteKey(one) === key; });
    }

    // Возвращает true, если добавили, и false, если убрали
    function toggleFavorite(item) {
        var key  = favoriteKey(item);
        var list = getFavorites();
        var rest = list.filter(function (one) { return favoriteKey(one) !== key; });
        var add  = rest.length === list.length;

        // Храним разобранное описание, а не исходную разметку: так запись в несколько раз меньше
        if (add) rest.unshift({ title: item.title, image: item.image, stream: item.stream, folder: item.folder, details: details(item) });

        Lampa.Storage.set(FAVORITES, rest);

        return add;
    }

    /* ---------- Битрейт ---------- */

    /*
     * В самом каталоге битрейта нет, он известен только видеопотоку. Обращение к потоку сервер
     * считает отдельным просмотром, а их число ограничено, поэтому списки сами не опрашиваем:
     * запоминаем то, что сообщил плеер, либо делаем один запрос по команде из меню.
     */
    var qualities;

    function getQualities() {
        if (!qualities) {
            var saved = Lampa.Storage.get(QUALITY, '[]');

            qualities = Array.isArray(saved) ? saved : [];
        }

        return qualities;
    }

    // Запись: [метка видео, ширина, высота, бит/с]
    function findQuality(hash) {
        return getQualities().filter(function (one) { return one[0] === hash; })[0];
    }

    function saveQuality(hash, width, height, bitrate) {
        qualities = getQualities().filter(function (one) { return one[0] !== hash; });
        qualities.unshift([hash, width, height, bitrate]);
        qualities = qualities.slice(0, QUALITY_SIZE);

        Lampa.Storage.set(QUALITY, qualities);
    }

    function qualityText(stream) {
        var found = stream && findQuality(viewHash(stream));

        if (!found) return '';

        return [found[1] && found[2] ? found[1] + '×' + found[2] : '', bitrateText(found[3])].filter(Boolean).join(', ');
    }

    function bitrateText(bitrate) {
        if (!bitrate) return '';

        return bitrate >= 1e6 ? (bitrate / 1e6).toFixed(1) + ' Мбит/с' : Math.round(bitrate / 1000) + ' кбит/с';
    }

    // Лучший вариант из главного плейлиста HLS или null
    function parseMaster(text, url) {
        var best  = null;
        var lines = String(text).split(/\r?\n/);

        // Вместо фильма сервер может отдать заглушку «превышен лимит»: токена из запроса в ней нет.
        // У медиатек VPortal токена в списке нет и у обычных фильмов
        if (/[?&]token=/.test(url) && text.indexOf('token=') < 0 && !fromPortal(url)) return null;

        lines.forEach(function (line) {
            if (line.indexOf('#EXT-X-STREAM-INF:') !== 0) return;

            var average = line.match(/[:,]AVERAGE-BANDWIDTH=(\d+)/);
            var peak    = line.match(/[:,]BANDWIDTH=(\d+)/);
            var size    = line.match(/[:,]RESOLUTION=(\d+)x(\d+)/) || [];
            var bitrate = parseInt((average || peak || [])[1], 10) || 0;

            if (bitrate && (!best || bitrate > best.bitrate)) {
                best = { width: parseInt(size[1], 10) || 0, height: parseInt(size[2], 10) || 0, bitrate: bitrate };
            }
        });

        return best;
    }

    var watching = { hash: '', ticks: 0 };
    var lasts    = 0;    // длительность того, что играет, в секундах

    /*
     * Битрейт, объявленный в самом потоке. Поле Bit_rate из getCurrentStreamInfo не годится:
     * на телевизоре оно равно 100 Мбит/с у любого фильма. На случай такой же заглушки здесь
     * неправдоподобные значения отбрасываем.
     */
    function tizenBitrate() {
        try {
            var numbers = String(window.webapis.avplay.getStreamingProperty('AVAILABLE_BITRATE')).match(/\d+/g) || [];

            return numbers.map(Number).filter(function (one) { return one >= 2e5 && one <= 8e7; }).sort(function (a, b) { return b - a; })[0] || 0;
        }
        catch (e) {
            return 0;
        }
    }

    // Размер кадра и битрейт видео, открытого в системном плеере Tizen
    function readTizenPlayer() {
        try {
            var streams = window.webapis.avplay.getCurrentStreamInfo();

            for (var i = 0; i < streams.length; i++) {
                if (streams[i].type !== 'VIDEO') continue;

                var extra = JSON.parse(streams[i].extra_info);

                return { width: parseInt(extra.Width, 10) || 0, height: parseInt(extra.Height, 10) || 0, bitrate: tizenBitrate() };
            }
        }
        catch (e) {}

        return null;
    }

    function onPlayerTime(e) {
        lasts = e.duration || 0;

        if (!watching.hash) return;

        // Первые отсчёты пропускаем: плеер ещё может помнить прошлую серию.
        // Заглушка сервера — бесконечный эфир, поэтому без нормальной длительности ничего не запоминаем
        if (++watching.ticks < 5 || !(e.duration > 60 && e.duration < 86400)) return;

        var hash  = watching.hash;
        var known = findQuality(hash);

        watching.hash = '';

        if (!known || !known[3]) {
            var now = readTizenPlayer();

            if (!now || !(now.bitrate || now.width)) return;

            saveQuality(hash, now.width, now.height, now.bitrate);

            known = findQuality(hash);
        }

        // Строка под названием в самом плеере
        try { if (known[3]) Lampa.PlayerInfo.set('bitrate', bitrateText(known[3])); }
        catch (err) {}
    }

    /* ---------- Возврат из меню телевизора ---------- */

    /*
     * Когда поверх видео открывают меню телевизора, Lampa отпускает плеер (suspend), а потом
     * возвращает его через restoreAsync. Если телевизор на это не отвечает, Lampa ждёт вечно
     * и откладывает запуск любого следующего видео до перезагрузки. Поэтому ждём не дольше
     * RESTORE_WAIT и сообщаем Lampa об ошибке: она снимает блокировку.
     *
     * Фильмы из каталога под меню не останавливаем вовсе: иначе не видно, как меняется
     * картинка при настройке изображения. Плеер отпускаем, только если меню открыто долго.
     */
    function guardRestore() {
        var av = window.webapis && window.webapis.avplay;

        if (!av || typeof av.restoreAsync !== 'function') return;

        var restore = av.restoreAsync;
        var suspend = av.suspend;
        var kept    = 0;      // таймер отложенной остановки; не 0 — фильм идёт под меню

        function keepPlaying() {
            clearTimeout(kept);
            kept = 0;

            if (!current) return suspend.call(av);

            kept = setTimeout(function () {
                kept = 0;

                try { if (document.hidden && current) suspend.call(av); }
                catch (e) {}
            }, KEEP_PLAYING);
        }

        // Плеер не останавливали: возвращать нечего, если телевизор сам его не закрыл
        function stillPlaying(success, failure) {
            var state = av.getState();

            if (state !== 'PLAYING' && state !== 'PAUSED') return failure({ name: 'PlayerClosedError' });

            var film = current;
            var time = av.getCurrentTime();

            success();

            setTimeout(function () {
                try {
                    if (!film || film !== current || document.hidden || av.getState() !== 'PLAYING' || av.getCurrentTime() !== time) return;
                }
                catch (e) { return; }

                Lampa.PlayerVideo.listener.send('error', { error: 'Видео остановилось после меню телевизора', fatal: true });
            }, FROZEN_WAIT);
        }

        function guarded(url, time, prepare, success, failure) {
            if (kept) {
                clearTimeout(kept);
                kept = 0;

                return stillPlaying(success, failure);
            }

            var done = false;

            function once(call) {
                return function (value) {
                    if (done) return;

                    done = true;
                    clearTimeout(timer);

                    if (call) call(value);
                };
            }

            var fail  = once(failure);
            var timer = setTimeout(function () {
                // Плеер остался на полпути, без закрытия он не откроет следующее видео
                try { av.stop(); } catch (e) {}
                try { av.close(); } catch (e) {}

                fail({ name: 'RestoreTimeoutError' });
            }, RESTORE_WAIT);

            try {
                return restore.call(av, url, time, prepare, once(success), fail);
            }
            catch (e) {
                done = true;
                clearTimeout(timer);

                throw e;
            }
        }

        try {
            av.restoreAsync = guarded;

            // Одно без другого нельзя: после пропущенной остановки обычный возврат не сработает
            if (av.restoreAsync === guarded && typeof suspend === 'function') av.suspend = keepPlaying;
        }
        catch (e) {}

        document.addEventListener('visibilitychange', function () {
            if (!document.hidden) returned = Date.now();
        });
    }

    var current  = null; // фильм из каталога, открытый в плеере
    var returned = 0;    // когда вернулись из меню; 0 — перезапуск уже использован

    // Обработчик ошибки видео: после меню телевизора один раз открываем его заново с того же места
    function reopen(video, open) {
        if (!returned || Date.now() - returned > REOPEN_TIME) return;

        returned = 0;

        // Закрываем сами: после неудачного возврата плеер может остаться открытым
        try { window.webapis.avplay.close(); } catch (e) {}

        open(video.url);
    }

    /* ---------- Проверка скорости ---------- */

    /*
     * Качает начало адреса и считает байты. Плейлист дочитывает до конца, видео — не дольше limit мс.
     * done(null, причина) — ошибка, done({ wait, time, bytes, text }) — время до первого ответа, всего, размер
     */
    function measure(url, limit, done) {
        var xhr    = new XMLHttpRequest();
        var began  = Date.now();
        var result = { wait: 0, time: 0, bytes: 0, text: '', url: url };
        var ended  = false;
        var list   = false;

        function finish(ok, reason) {
            if (ended) return;

            ended = true;

            clearTimeout(timer);

            result.time = Date.now() - began;

            if (ok && list) result.text = xhr.responseText;

            xhr.onreadystatechange = xhr.onprogress = xhr.onload = xhr.onerror = null;

            xhr.abort();

            done(ok ? result : null, reason);
        }

        // Сервер молчит — это ошибка, видео идёт слишком долго — считаем по тому, что пришло
        var timer = setTimeout(function () { finish(result.bytes > 0 && !list, 'сервер не ответил за ' + Math.round(limit / 1000) + ' секунд'); }, limit);

        xhr.open('GET', playable(url), true);

        try { xhr.overrideMimeType('text/plain; charset=x-user-defined'); } catch (e) {}

        xhr.onreadystatechange = function () {
            if (xhr.readyState !== 2) return;

            result.wait = Date.now() - began;

            // Сервер мог переадресовать: части видео лежат уже там
            result.url = xhr.responseURL || url;

            if (xhr.status >= 400) return finish(false, 'сервер ответил ошибкой ' + xhr.status);

            list = /mpegurl/i.test(xhr.getResponseHeader('Content-Type') || '') || /\.m3u8?([?#]|$)/i.test(url);
        };

        xhr.onprogress = function (e) {
            result.bytes = e.loaded;

            if (!list && e.loaded > SPEED_BYTES) finish(true);
        };

        xhr.onload  = function () { finish(true); };

        // Браузер не говорит, что именно случилось: нет связи или сервер отдаёт видео только плееру
        xhr.onerror = function () { finish(false, 'нет связи с сервером видео, или он не разрешает такую проверку. Если фильм при этом идёт, верно второе'); };

        xhr.send();

        return function () {
            ended = true;

            clearTimeout(timer);

            xhr.abort();
        };
    }

    function playlistLines(text) {
        return text.split(/\r?\n/).map(trim).filter(Boolean);
    }

    /*
     * Повторяет то, что делает плеер при запуске: список качеств, список частей, первые части видео.
     * done(null, причина) или done({ start, speed, need }): мс до первого байта видео, бит/с, сколько нужно фильму
     */
    function checkSpeed(stream, done) {
        var cancel = null;
        var start  = 0;
        var need   = 0;
        var stub   = false;
        var bytes  = 0;
        var time   = 0;

        function step(name, url, limit, next) {
            cancel = measure(url, limit, function (result, reason) {
                if (!result) return total(name + ': ' + reason);

                next(result);
            });
        }

        function total(reason) {
            done(bytes && time ? { start: start, speed: bytes * 8000 / time, need: need, stub: stub } : null, reason || 'сервер прислал пустой ответ');
        }

        function parts(urls) {
            if (!urls.length || time > SPEED_TIME || bytes > SPEED_BYTES) return total();

            step('Видео', urls[0], 20000, function (result) {
                if (!bytes) start += result.wait;

                bytes += result.bytes;
                time  += result.time;

                parts(urls.slice(1));
            });
        }

        function media(text, url) {
            var lines = playlistLines(text);

            parts(lines.filter(function (line) { return line.charAt(0) !== '#'; }).slice(0, 8).map(function (line) { return resolveUrl(line, url); }));
        }

        step('Ссылка на фильм', stream, 20000, function (first) {
            // Обычный файл, без списков
            if (!first.text) {
                start = first.wait;
                bytes = first.bytes;
                time  = first.time;

                return total();
            }

            start = first.time;

            var best = parseMaster(first.text, stream);

            if (!/#EXT-X-STREAM-INF/.test(first.text)) return media(first.text, first.url);

            // Самое высокое качество: по нему видно, хватит ли скорости
            var lines = playlistLines(first.text);
            var url   = '';
            var top   = -1;

            lines.forEach(function (line, index) {
                var rate = parseInt((line.match(/^#EXT-X-STREAM-INF:.*?BANDWIDTH=(\d+)/) || [])[1], 10) || 0;
                var next = lines[index + 1] || '#';

                if (/^#EXT-X-STREAM-INF/.test(line) && next.charAt(0) !== '#' && rate > top) {
                    top = rate;
                    url = next;
                }
            });

            if (!url) return done(null, 'сервер прислал список без видео');

            // parseMaster узнаёт заглушку «превышен лимит просмотров»
            need = best ? best.bitrate : top;
            stub = !best;

            url = resolveUrl(url, first.url);

            step('Список частей', url, 20000, function (second) {
                start += second.time;

                media(second.text, second.url);
            });
        });

        return function () { if (cancel) cancel(); };
    }

    /* ---------- Прямой адрес фильма ---------- */

    function portalKeys() {
        return getSources().map(function (source) {
            var portal = readPortal(source.url);

            return portal && portal.request.key ? '=' + encodeURIComponent(portal.request.key) : '';
        }).filter(Boolean);
    }

    // Ссылка медиатеки VPortal: в ней стоит ключ одной из добавленных медиатек
    function fromPortal(stream, keys) {
        return (keys || portalKeys()).some(function (key) { return stream.indexOf(key) > 0; });
    }

    /*
     * Медиатека даёт ссылку на распределитель, а он переадресует на сервер с фильмом. Lampa открывает
     * ссылку дважды, сама и плеером, и оба раза идёт через распределитель. Узнаём конечный адрес один раз
     * и отдаём сразу его. Не вышло за DIRECT_WAIT — играем исходную ссылку, как раньше.
     */
    function directLink(stream, done) {
        var xhr   = new XMLHttpRequest();
        var ended = false;
        var timer = setTimeout(function () { finish(''); }, DIRECT_WAIT);

        function stop() {
            ended = true;

            clearTimeout(timer);

            xhr.onreadystatechange = xhr.onerror = null;
            xhr.abort();
        }

        function finish(url) {
            if (ended) return;

            stop();

            done(/^https?:\/\/.+\.m3u8/i.test(url) ? url : playable(stream));
        }

        xhr.open('GET', playable(stream), true);

        xhr.onreadystatechange = function () {
            if (xhr.readyState === 2) finish(xhr.status === 200 ? xhr.responseURL : '');
        };

        xhr.onerror = function () { finish(''); };

        xhr.send();

        return stop;
    }

    function seconds(ms) {
        return (ms / 1000).toFixed(1).replace('.', ',') + ' с';
    }

    function speedReport(found) {
        var lines = [
            'Начало видео: через ' + seconds(found.start),
            'Скорость загрузки: ' + bitrateText(found.speed),
            found.need ? 'Нужно этому фильму: ' + bitrateText(found.need) : '',
            list_time ? 'Последний список загружен за ' + seconds(list_time) : ''
        ];

        if (found.stub) lines.push('Возможно, вместо фильма сервер показал сообщение о лимите просмотров, тогда эти цифры не о фильме.');
        else if (found.need && found.speed < found.need * 1.3) lines.push('Скорости мало, фильм будет останавливаться. Проверьте так же фильм из другого каталога: если там быстро, причина в этом сервере, если тоже медленно — в интернете или Wi-Fi.');
        else if (found.start > 3000) lines.push('Скорости хватает, но сервер долго отвечает, поэтому фильм начинается не сразу.');
        else lines.push('Сервер отвечает быстро, скорости хватает.');

        return lines.filter(Boolean);
    }

    /* ---------- Просмотр и история ---------- */

    // Что сейчас отдано плееру: метка просмотра -> функция, создающая запись истории
    var session = {};
    var played  = {};    // все метки, отданные плееру, включая не попадающие в историю
    var queue   = null;  // { start, videos } — запущенное и его плейлист с отложенными адресами
    var waiting = null;  // отмена запроса адреса следующей серии

    function getHistory() {
        var list = Lampa.Storage.get(HISTORY, '[]');

        return Array.isArray(list) ? list : [];
    }

    function forget(key) {
        Lampa.Storage.set(HISTORY, getHistory().filter(function (one) { return one.key !== key; }));
    }

    function remember(record) {
        var list = getHistory().filter(function (one) { return one.key !== record.key; });

        list.unshift(record);

        Lampa.Storage.set(HISTORY, list.slice(0, HISTORY_SIZE));
    }

    function percentOf(stream) {
        return Lampa.Timeline.view(viewHash(stream)).percent || 0;
    }

    // Начатое и не досмотренное. Сериал остаётся в списке, пока в сезоне есть следующая серия
    function unfinished() {
        return getHistory().filter(function (one) {
            var percent = percentOf(one.stream);

            return one.list ? percent < WATCHED || one.next : percent > 0 && percent < WATCHED;
        }).slice(0, HISTORY_SHOW);
    }

    /*
     * list — что положить в плейлист плеера.
     * options.series  — это серии: подписываем их названием сериала и помним одной записью
     * options.heading — название сериала
     * options.url     — адрес списка серий
     * options.hidden  — не запоминать в «Продолжить просмотр»
     */
    function startPlayback(item, list, options) {
        session = {};
        played  = {};

        var keys   = portalKeys();
        var videos = list.map(function (one, index) {
            var hash = viewHash(one.stream);
            var name = details(one).name;

            played[hash] = true;

            if (!options.hidden) session[hash] = function () {
                var next = list[index + 1];

                return {
                    key: options.series ? viewHash(options.url) : hash,
                    title: options.series ? options.heading : one.title,
                    image: one.image,
                    stream: one.stream,
                    details: options.series ? null : details(one),
                    list: options.series ? options.url : '',
                    episode: options.series ? name : '',
                    next: options.series && next ? details(next).name : ''
                };
            };

            return {
                title: options.series ? name : one.title,
                url: playable(one.stream),
                timeline: Lampa.Timeline.view(hash),
                error: reopen
            };
        });

        var first = videos[list.indexOf(item)];
        var start = {};

        for (var key in first) start[key] = first[key];

        if (options.series && options.heading) start.title = options.heading + ' — ' + first.title;

        // Внешним плеерам нужны обычные ссылки, поэтому им отдаём копию списка
        start.playlist = videos.map(function (video) {
            return { title: video.title, url: video.url, timeline: video.timeline, error: video.error };
        });

        // Свой плеер вместо адреса принимает функцию и ждёт, пока она его узнает
        function delay() {
            videos.forEach(function (video, index) {
                if (video !== first && fromPortal(list[index].stream, keys)) video.url = resolver(video, list[index].stream);
            });
        }

        function resolver(video, stream) {
            return function (ready) {
                waiting = directLink(stream, function (url) {
                    waiting = null;

                    // Остальные адреса при следующем переключении узнаем заново: конечный адрес временный
                    first = video;
                    delay();

                    // Адрес меняем в самом списке: по нему Lampa находит текущую серию
                    video.url = url;

                    ready();
                });
            };
        }

        // Запускаем то, что сейчас играет, заново и с начала
        function repeat() {
            var index = current === start ? list.indexOf(item) : videos.indexOf(current);
            var video = videos[index];

            if (!video) return false;

            // Иначе Lampa предложит продолжить с последней минуты
            video.timeline.percent = video.timeline.time = 0;

            if (fromPortal(list[index].stream, keys)) video.url = resolver(video, list[index].stream);

            Lampa.PlayerPlaylist.listener.send('select', { playlist: videos, position: index, item: video });

            return true;
        }

        function play() {
            delay();

            queue = { start: start, videos: videos, repeat: repeat };

            Lampa.Player.play(start);
            Lampa.Player.playlist(videos);
        }

        if (!fromPortal(item.stream, keys)) return play();

        var cancel = directLink(item.stream, function (url) {
            Lampa.Loading.stop();

            // Адрес меняем и в списке: по нему Lampa находит текущую серию
            start.url = first.url = url;

            play();
        });

        Lampa.Loading.start(function () {
            cancel();

            Lampa.Loading.stop();
        });
    }

    // Приходит и при запуске, и при каждом переключении серии внутри плеера
    function onPlayerStart(data) {
        var hash   = data && data.timeline ? data.timeline.hash : '';
        var record = session[hash];

        lasts    = 0;
        watching = { hash: played[hash] ? hash : '', ticks: 0 };
        current  = played[hash] ? data : null;

        if (record) remember(record());

        // Lampa при запуске берёт список для внешних плееров, возвращаем свой
        if (queue && queue.start === data) Lampa.Player.playlist(queue.videos);
    }

    /*
     * Конец видео. Lampa сама включает следующее из плейлиста, поэтому своё действие ставим перед ней.
     * Заглушки сервера короткие или без длительности, их не повторяем
     */
    function guardEnd() {
        var events = Lampa.PlayerVideo.listener;
        var send   = events.send;

        events.send = function (type) {
            if (type === 'ended' && current && queue) {
                var end = afterEnd();

                if (end === 'repeat' && lasts > 60 && lasts < 86400 && queue.repeat()) return;
                if (end === 'next') return Lampa.PlayerPlaylist.next();
            }

            return send.apply(events, arguments);
        };
    }

    function onPlayerDestroy() {
        current = null;

        // Плеер закрыли, не дождавшись адреса следующей серии
        if (waiting) waiting();

        waiting = null;
    }

    function toContent() {
        Lampa.Controller.toggle('content');
    }

    function ask(title, value, done) {
        Lampa.Input.edit({ title: title, value: value || '', free: true, nosave: true, confirmOnly: true, onCancel: toContent }, function (text) {
            toContent();

            text = trim(text);

            if (text) done(text);
        });
    }

    function push(params) {
        params.component = COMPONENT;
        params.page      = 1;

        Lampa.Activity.push(params);
    }

    /* ---------- Новые фильмы ---------- */

    /*
     * Даты добавления каталоги не сообщают. Берём их собственные разделы «Новинки» и запоминаем день,
     * когда фильм встретился впервые. То, что лежало там при первом просмотре, считаем добавленным в этот день.
     * В медиатеках VPortal «Новинок» нет, зато новое стоит в начале раздела и номер фильма растёт с добавлением.
     */
    var news = null;    // собранное: { time, key, items, notes }

    function today() {
        return Math.floor((Date.now() - new Date().getTimezoneOffset() * 60000) / 86400000);
    }

    function plainTitle(title) {
        return title.replace(/\s*\(\d+\)\s*$/, '').toLowerCase();
    }

    function isNews(item) {
        return item.folder && !item.search && !item.adult && /новинк|новые|недавн|последние/i.test(item.title) && !/сериал|новогод|шоу/i.test(item.title);
    }

    function isFilms(item) {
        return item.folder && !item.search && !item.adult && /фильм|кино|ultra|uhd|4k/i.test(item.title) && !/сериал|^топ|рекоменд|новогод|эрот|18\+|шоу|музык/i.test(item.title);
    }

    // Номер постера растёт вместе с каталогом: больше номер — позже добавлен
    function posterNumber(item) {
        return parseInt((String(item.image).match(/\/screenshots\/\d+\/(\d+)\.\w+$/) || [])[1], 10) || 0;
    }

    function dayText(day) {
        var months = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
        var date   = new Date(day * 86400000);

        return date.getUTCDate() + ' ' + months[date.getUTCMonth()];
    }

    /*
     * groups: [{ key, source, items, portal }] — разделы новинок; portal — обычный раздел медиатеки, новизна по номеру.
     * Оставляет добавленное за NEWS_DAYS, свежее первым.
     * Точный день известен только у того, что появилось в уже знакомом разделе
     */
    function pickNews(groups) {
        var store  = Lampa.Storage.get(SEEN, '{}') || {};
        var known  = store.groups || {};
        var films  = {};
        var now    = today();
        var found  = {};
        var titles = {};
        var result = [];
        var list   = [];
        var newest = {};   // самый большой номер в каждой медиатеке
        var tops   = {};   // и в каждом её разделе
        var counts = {};

        groups.forEach(function (group) {
            if (!group.portal) return;

            tops[group.key] = group.items.reduce(function (top, item) { return Math.max(top, item.order); }, known[group.key] || 1);
            newest[group.source] = Math.max(newest[group.source] || 0, tops[group.key]);
        });

        (store.films || []).forEach(function (one) { films[one[0]] = one; });

        groups.forEach(function (group) {
            group.items.forEach(function (item) {
                var hash = viewHash(item.stream);
                var full = details(item);
                var name = item.title.toLowerCase().replace(/\s*\(\d{4}\)\s*$/, '').replace(/\s+/g, ' ') + '|' + (full.year || (item.title.match(/\((\d{4})\)\s*$/) || [])[1] || '');

                // Давно добавленный фильм, который просто передвинули в начало списка
                if (group.portal && !films[hash] && (item.order < newest[group.source] - NEWS_SPAN || known[group.key] && item.order <= known[group.key])) return;

                if (!films[hash]) films[hash] = [hash, now, known[group.key] ? 1 : 0];
                if (!found[hash]) list.push(films[hash]);

                // Один и тот же фильм бывает в нескольких разделах и каталогах
                if (found[hash] || titles[name] || films[hash][1] <= now - NEWS_DAYS) return found[hash] = true;

                found[hash] = titles[name] = true;

                var copy = {};

                for (var key in item) copy[key] = item[key];

                copy.details = {};

                for (var field in full) copy.details[field] = full[field];

                if (films[hash][2]) copy.details.added = 'добавлен ' + dayText(films[hash][1]);

                result.push({ item: copy, day: films[hash][1], exact: films[hash][2], number: item.order || posterNumber(item), source: group.source, index: result.length });
            });
        });

        groups.forEach(function (group) { if (!group.partial) known[group.key] = tops[group.key] || 1; });

        // Сначала то, что лежит в новинках сейчас: о нём забывать нельзя, иначе оно снова станет новым
        Lampa.Storage.set(SEEN, {
            groups: known,
            films: list.concat((store.films || []).filter(function (one) { return !found[one[0]]; })).slice(0, SEEN_SIZE)
        });

        // Номера разных каталогов несравнимы: сравниваем места, чтобы каталоги шли вперемешку
        result.sort(function (a, b) { return b.number - a.number || a.index - b.index; }).forEach(function (one) {
            one.place = counts[one.source] = (counts[one.source] || 0) + 1;
        });

        return result.sort(function (a, b) {
            return b.exact - a.exact || b.day - a.day || a.place - b.place || a.index - b.index;
        }).map(function (one) { return one.item; });
    }

    // Собирает новинки из всех каталогов. done(items, notes). Возвращает функцию отмены
    function collectNews(done) {
        // Копии: пометки о ходе сбора не должны попасть в сохранённые каталоги
        var sources = getSources().map(function (one) { return { title: one.title, url: one.url }; });
        var key     = JSON.stringify(sources);
        var groups  = [];
        var notes   = [];
        var queue   = [];
        var active  = [];
        var stopped = false;

        if (news && news.key === key && Date.now() - news.time < NEWS_LIFE) {
            done(news.items, []);

            return function () {};
        }

        // По три запроса сразу: быстрее, чем по одному, и не перегружает сервер
        function next() {
            while (!stopped && queue.length && active.length < 3) run(queue.shift());

            if (stopped || queue.length || active.length) return;

            stopped = true;

            sources.forEach(function (source) {
                if (source.failed) notes.push('«' + source.title + '» ответил не полностью');
                else if (!source.news) notes.push('В «' + source.title + '» нет раздела новинок');
            });

            var items = pickNews(groups);

            // Неполный ответ не запоминаем, чтобы в следующий раз спросить снова
            if (items.length && !sources.some(function (source) { return source.failed; })) news = { time: Date.now(), key: key, items: items };

            done(items, notes);
        }

        function run(task) {
            var network = new Lampa.Reguest();

            active.push(network);

            function finish() {
                active = active.filter(function (one) { return one !== network; });

                next();
            }

            load(network, task.url, function (data) {
                if (stopped) return;

                task.read(data);
                finish();
            }, function () {
                if (stopped) return;

                task.source.failed = true;

                // Недочитанный раздел ещё не знаком: остальное в нём не должно выглядеть новым
                if (task.group) task.group.partial = true;

                finish();
            }, true);
        }

        // first — уже загруженное начало раздела медиатеки, в котором нет «Новинок»
        function readNews(source, folder, path, first) {
            var group = { key: viewHash(source.url) + path + '/' + plainTitle(folder.title), source: viewHash(source.url), items: [], portal: !!first };
            var parts = 0;

            source.news = true;

            function read(data) {
                group.items = group.items.concat(data.items.filter(function (item) { return item.stream && !item.adult; }));

                if (!parts) groups.push(group);
                if (data.more && ++parts < NEWS_PARTS) queue.push({ source: source, group: group, url: data.more, read: read });
            }

            if (first) read(first);
            else queue.push({ source: source, url: folder.folder, group: group, read: read });
        }

        sources.forEach(function (source) {
            queue.push({ source: source, url: source.url, read: function (root) {
                root.items.filter(isNews).forEach(function (folder) { readNews(source, folder, ''); });

                root.items.filter(function (item) { return isFilms(item) && !isNews(item); }).forEach(function (section) {
                    queue.push({ source: source, url: section.folder, read: function (data) {
                        var folders = data.items.filter(isNews);

                        folders.forEach(function (folder) { readNews(source, folder, '/' + plainTitle(section.title)); });

                        if (!folders.length && readPortal(source.url) && data.items.some(function (item) { return item.stream; })) readNews(source, section, '', data);
                    } });
                });
            } });
        });

        next();

        return function () {
            stopped = true;

            active.forEach(function (one) { one.clear(); });
        };
    }

    /* ---------- Общий поиск Lampa ---------- */

    // Карточка для общего поиска. Ссылку на видео в неё не кладём: Lampa хранит результаты
    // сутки, а токен в ссылке устаревает. При выборе каталог открывается заново
    function searchCard(item, url, searching) {
        var d    = details(item);
        var card = {
            title: item.folder ? d.name.replace(/\s*\(\d+\)$/, '') : d.name,
            img: item.image || './img/img_broken.svg',
            release_date: d.year ? d.year + '-01-01' : '',
            vote_average: d.rating,
            xmlcat: { url: url, key: favoriteKey(item), folder: item.folder, searching: searching },
            params: {}
        };

        // Только постер, год и рейтинг: меню и закладки Lampa рассчитаны на карточки TMDB
        try { card.params.module = Lampa.Maker.module('Card').only('Card', 'Release', 'Ratting', 'Style', 'Callback'); }
        catch (e) {}

        return card;
    }

    // Ищет в одном каталоге. done(карточки, текст ошибки) вызывается один раз
    function searchSource(source, query, done) {
        var network = new Lampa.Reguest();

        function finish(items, url, searching) {
            done(items.filter(function (item) { return !item.search && !item.adult; }).map(function (item) {
                return searchCard(item, url, searching);
            }));
        }

        function fail(error) { done([], error); }

        load(network, source.url, function (data) {
            var form = data.items.filter(function (item) { return item.search && item.folder; })[0];

            if (form) {
                var url = withSearch(form.folder, query);

                return loadSearch(network, url, function (found) { finish(found.items, url, true); }, fail);
            }

            // Своего поиска у каталога нет — ищем по названиям на его первой странице
            finish(data.items.filter(function (item) { return item.title.toLowerCase().indexOf(query.toLowerCase()) >= 0; }), source.url, false);
        }, fail);
    }

    function addGlobalSearch() {
        if (!Lampa.Search || !Lampa.Search.addSource) return;

        var turn = 0;

        var global = {
            title: NAME,
            params: { save: true },
            search: function (params, oncomplete) {
                var query   = trim(decodeURIComponent(params.query));
                var sources = getSources();
                var lines   = [];
                var left    = sources.length;
                var mine    = ++turn;

                global.params.nofound = left ? 'По запросу ничего не найдено' : 'Сначала добавьте ссылку на каталог в разделе «' + NAME + '»';

                if (!left) return oncomplete([]);

                sources.forEach(function (source, index) {
                    searchSource(source, query, function (cards, error) {
                        // Пока ждали ответа, пользователь ищет уже другое
                        if (mine !== turn) return;

                        if (error) global.params.nofound = source.title + ': ' + error;

                        lines[index] = { title: source.title, results: cards };

                        if (!--left) oncomplete(lines.filter(function (line) { return line.results.length; }));
                    });
                });
            },
            onSelect: function (params, close) {
                var card   = params.element;
                var target = card.xmlcat;

                close();

                if (target.folder) push({ url: target.folder, title: card.title });
                else push({ url: target.url, title: target.searching ? card.title : params.data.title, searching: target.searching, find: target.key });
            }
        };

        Lampa.Search.addSource(global);
    }

    /* ---------- Экран ---------- */

    function Component(object) {
        var self     = this;
        var network  = new Lampa.Reguest();
        var scroll   = new Lampa.Scroll({ mask: true, over: true, step: 250 });
        var html     = $('<div class="xmlcat"></div>');
        var info     = $('<div class="xmlcat__info"><div class="xmlcat__name"></div><div class="xmlcat__meta"></div><div class="xmlcat__text"></div></div>');
        var tools    = $('<div class="xmlcat__tools"></div>');
        var recent   = $('<div class="xmlcat__recent"></div>');
        var grid     = $('<div class="xmlcat__grid"></div>');
        var side     = $('<div class="xmlcat__side"><img class="xmlcat__poster"/><div class="xmlcat__about"><div class="xmlcat__name"></div><div class="xmlcat__meta"></div><div class="xmlcat__people"></div><div class="xmlcat__full"></div></div></div>');
        var panes    = $('<div class="xmlcat__panes"></div>');
        var view     = '';      // вид, в котором экран нарисован сейчас
        var rows     = false;   // список слева, описание справа
        var described = false;  // есть ли у элементов описания
        var poster_timer;
        var favorite_keys;
        var updateTools = function () {};
        var onToggle    = function () {};
        var all      = [];
        var items    = [];
        var drawn    = 0;
        var tiles    = false;
        var heading  = object.title;   // название раздела из самого плейлиста: «24 часа. Сезон 1»
        var last     = false;
        var empty    = false;
        var destroyed = false;
        var source    = null;    // загруженный список; у портала он догружается частями
        var loading   = false;
        var cancelNews = null;
        var wanted    = 0;       // докуда список нужно дорисовать

        this.create = function () {
            panes.append(scroll.render()).append(side);
            html.append(info).append(panes);
            scroll.minus(info);
            scroll.append(tools);
            if (!object.url && !object.favorites && !object.news) scroll.append(recent);
            scroll.append(grid);
            scroll.onEnd = function () { drawMore(); };

            if (object.favorites) build({ title: 'Избранное', items: getFavorites() });
            else if (object.news) {
                this.activity.loader(true);

                cancelNews = collectNews(function (found, notes) {
                    if (destroyed) return;

                    if (!found.length) return showError(notes.join('. ') || 'За последний месяц новых фильмов не появилось', 'Новых фильмов нет');

                    build({ title: 'Новые фильмы', items: found });

                    if (notes.length) Lampa.Noty.show(notes.join('. '));
                });
            }
            else if (object.url) {
                this.activity.loader(true);

                loadSearch(network, object.url, function (data) { if (!destroyed) build(data); }, function (text) { if (!destroyed) showError(text); });
            }
            else buildSources();

            return this.render();
        };

        function ready() {
            self.activity.loader(false);
            self.activity.toggle();
        }

        function showError(text, title) {
            if (destroyed) return;

            empty = new Lampa.Empty({ title: title || 'Каталог не открылся', descr: text });

            html.empty().append(empty.render());

            ready();
        }

        /* Список источников */

        function buildSources() {
            info.addClass('xmlcat__info--short');
            scroll.minus(info);

            homeInfo();

            tiles = true;
            grid.addClass('xmlcat__grid--tiles');

            var favorites = tile('Избранное');

            favorites.on('hover:enter', function () { push({ url: '', favorites: true, title: 'Избранное' }); });

            // Число обновляем при каждом возврате на этот экран
            onToggle = function () {
                favorites.find('.xmlcat-tile__count').text(getFavorites().length || '');
                grid.toggleClass('xmlcat__grid--lines', currentView() === 'list');
                color.find('.xmlcat-tile__count').text(COLORS[currentColor()].toLowerCase());

                drawRecent();
            };

            getSources().forEach(function (source, index) {
                var card = tile(source.title);

                card.on('hover:enter', function () {
                    push({ url: source.url, title: source.title });
                });

                card.on('hover:long', function () { sourceMenu(source, index); });

                addCard(card);
            });

            if (getSources().length) {
                var fresh = tile('Новые фильмы', 'за месяц');

                fresh.on('hover:enter', function () { push({ url: '', news: true, title: 'Новые фильмы' }); });

                addCard(fresh);
            }

            addCard(favorites);

            var add = tile('Добавить ссылку', '+');

            add.on('hover:enter', addSource);

            addCard(add);

            var color = tile('Цвет фона');

            color.on('hover:enter', function () {
                Lampa.Select.show({
                    title: 'Цвет фона',
                    items: Object.keys(COLORS).map(function (key) {
                        return { title: COLORS[key], color: key, selected: key === currentColor() };
                    }),
                    // Показываем цвет сразу, пока его только выбирают
                    onFocus: function (choice) { paintBackdrop(choice.color); },
                    onBack: function () {
                        paintBackdrop();
                        toContent();
                    },
                    onSelect: function (choice) {
                        Lampa.Storage.set(COLOR_PARAM, choice.color);

                        paintBackdrop();
                        toContent();
                    }
                });
            });

            addCard(color);

            ready();
        }

        function homeInfo() {
            setInfo('Мои каталоги', '', 'Удерживайте OK на каталоге, чтобы переименовать или удалить его, а на фильме — чтобы добавить в избранное.');
        }

        /* Продолжить просмотр */

        function drawRecent() {
            var list = unfinished();
            var now  = JSON.stringify(list.map(function (one) { return [one.key, one.stream, percentOf(one.stream) >= WATCHED]; }));

            // Полоски просмотра Lampa обновляет сама, перерисовываем только при смене состава
            if (recent.data('drawn') === now) return;

            recent.data('drawn', now).empty();

            if (!list.length) return;

            recent.append('<div class="xmlcat__heading">Продолжить просмотр</div>');

            var row = $('<div class="xmlcat__grid"></div>');

            list.forEach(function (record) { row.append(recentCard(record)); });

            recent.append(row).append('<div class="xmlcat__heading">Каталоги</div>');
        }

        function recentCard(record) {
            var ended   = percentOf(record.stream) >= WATCHED;
            var episode = ended ? record.next : record.episode;
            var item    = { title: record.title, image: record.image, descr: '' };

            if (record.details) item.details = record.details;

            var card = posterCard(item);
            var name = details(item).name;

            if (episode) card.find('.xmlcat-card__year').text(episode);
            if (!ended) card.find('.xmlcat-card__view').append(Lampa.Timeline.render(Lampa.Timeline.view(viewHash(record.stream))));

            function show() {
                last = card[0];

                var percent = ended ? 0 : percentOf(record.stream);

                setInfo(name, [episode || details(item).year, percent ? 'просмотрено ' + percent + '%' : '', ended ? '' : qualityText(record.stream)].filter(Boolean).join('  •  '));
            }

            card.on('hover:focus', function () {
                show();
                scroll.update(card, true);
            });

            card.on('hover:hover', show);
            card.on('hover:enter', function () { resume(record); });
            card.on('hover:long', function () { recentMenu(record, name); });

            return card;
        }

        function resume(record) {
            var item = { title: record.title, image: record.image, stream: record.stream, details: record.details, descr: '' };

            if (!record.list) return startPlayback(item, [item], {});

            self.activity.loader(true);

            load(network, record.list, function (data) {
                if (destroyed) return;

                self.activity.loader(false);

                var list  = data.items.filter(function (one) { return one.stream; });
                var index = -1;

                list.forEach(function (one, i) { if (viewHash(one.stream) === viewHash(record.stream)) index = i; });

                // Серию убрали или переложили — показываем список серий
                if (index < 0) return push({ url: record.list, title: record.title });

                if (percentOf(record.stream) >= WATCHED && list[index + 1]) index++;

                startPlayback(list[index], list, { series: true, heading: record.title, url: record.list });
            }, function (error) {
                if (destroyed) return;

                self.activity.loader(false);
                Lampa.Noty.show(error);
            });
        }

        function recentMenu(record, name) {
            var menu = [{ title: 'Продолжить', resume: true }];

            if (record.list) menu.push({ title: 'Список серий', list: true });

            menu.push({ title: 'Убрать из списка', subtitle: 'Место просмотра сохранится', remove: true });

            Lampa.Select.show({
                title: name,
                items: menu,
                onBack: toContent,
                onSelect: function (action) {
                    if (action.remove) forget(record.key);

                    toContent();

                    if (action.resume) resume(record);
                    if (action.list) push({ url: record.list, title: record.title });
                }
            });
        }

        function reload() {
            Lampa.Activity.replace({});
        }

        function addSource() {
            ask('Ссылка на каталог: XML или portal::', '', function (text) {
                var url = portalLink(text) || resolveUrl(/^[a-z][a-z0-9+.\-]*:\/\//i.test(text) ? text : 'http://' + text);

                if (!url || !/^https?:\/\/[^\/\s]+\S*$/i.test(url)) return Lampa.Noty.show('Нужна ссылка, начинающаяся с http://, https:// или portal::');

                if (getSources().some(function (one) { return one.url === url; })) return Lampa.Noty.show('Этот каталог уже добавлен');

                self.activity.loader(true);

                // Сохраняем только ссылку, которая действительно открывается
                load(network, url, function (data) {
                    if (destroyed) return;

                    var list = getSources();

                    list.push({ title: data.title || url.replace(/^https?:\/\/([^\/?#]+).*$/i, '$1'), url: url });

                    setSources(list);
                    reload();
                }, function (error) {
                    if (destroyed) return;

                    self.activity.loader(false);
                    Lampa.Noty.show(error);
                });
            });
        }

        function sourceMenu(source, index) {
            Lampa.Select.show({
                title: source.title,
                items: [{ title: 'Переименовать', rename: true }, { title: 'Удалить', remove: true }],
                onBack: toContent,
                onSelect: function (action) {
                    toContent();

                    if (action.remove) {
                        setSources(getSources().filter(function (one) { return one.url !== source.url; }));
                        reload();
                    }
                    else ask('Название каталога', source.title, function (text) {
                        var list = getSources();

                        if (list[index]) list[index].title = text;

                        setSources(list);
                        reload();
                    });
                }
            });
        }

        /* Содержимое каталога */

        function build(data) {
            if (destroyed) return;

            source = data;

            // Поиск ставим первым, чтобы не листать до него весь список
            all = data.items.filter(function (item) { return item.search; }).concat(data.items.filter(function (item) { return !item.search; }));

            if (!all.length && object.favorites) return showError('Удерживайте OK на фильме или сериале и выберите «В избранное»', 'В избранном пусто');
            if (!all.length) return object.searching ? showError('Проверьте, как написано название, или введите только одно слово из него', 'Ничего не найдено') : showError('В этом разделе пока пусто', 'Пусто');

            // Плитки вместо постеров — для папок и для серий, где у всех одна и та же картинка
            var images = {};

            all.forEach(function (item) { if (item.image) images[item.image] = true; });

            var count = Object.keys(images).length;

            tiles = !object.favorites && !object.news && (!count || (count === 1 && all.length > 1 && !object.searching));

            // Пришли из общего поиска — сразу встаём на выбранный фильм
            if (object.find && object.focused === undefined) {
                all.forEach(function (item, index) {
                    if (object.focused === undefined && favoriteKey(item) === object.find) object.focused = index;
                });
            }

            described = all.some(function (item) { return details(item).text || details(item).year; });
            heading   = data.title || object.title;

            if (!tiles || all.length > 60) drawTools();

            layout();

            ready();
        }

        // Рисует экран в выбранном виде. Вызывается и при смене вида, место в списке сохраняется
        function layout() {
            view = currentView();
            rows = view === 'list';

            html.toggleClass('xmlcat--rows', rows);
            grid.toggleClass('xmlcat__grid--tiles', tiles && !rows);
            grid.toggleClass('xmlcat__grid--big', view === 'big');
            info.toggleClass('xmlcat__info--short', !described);

            // В виде «список» верхней панели нет, и вся высота достаётся списку
            if (rows) scroll.minus();
            else scroll.minus(info);

            Lampa.Layer.update(html[0]);

            setInfo(heading);
            applyView();
            scroll.reset();

            // Возврат на экран, который Lampa успела выгрузить из памяти
            drawMore((object.focused || 0) + CHUNK);

            last = items.length && object.focused ? grid.children()[object.focused] || false : false;
        }

        function applyView() {
            var filter = (object.filter || '').toLowerCase();

            items = all.filter(function (item) { return !filter || item.title.toLowerCase().indexOf(filter) >= 0; });

            if (object.sort === 'title') items.sort(function (a, b) { return a.title.localeCompare(b.title); });
            if (object.sort === 'year') items.sort(function (a, b) { return (details(b).year || 0) - (details(a).year || 0); });
            if (object.sort === 'rating') items.sort(function (a, b) { return details(b).rating - details(a).rating; });

            drawn = 0;
            wanted = 0;
            grid.empty();

            if (!items.length) grid.append('<div class="xmlcat__none">Ничего не найдено</div>');

            updateTools();
        }

        function drawTools() {
            var find = $('<div class="xmlcat__button selector"></div>');
            var sort = $('<div class="xmlcat__button selector"></div>');
            var look = $('<div class="xmlcat__button selector"></div>');

            function label() {
                look.text('Вид: ' + VIEWS[currentView()].toLowerCase());

                if (source.more) return find.text('Всего: ' + (source.total || 'много') + ', список догружается при прокрутке');

                find.text(object.filter ? 'Найдено по «' + object.filter + '»: ' + items.length + ' — сбросить' : 'Найти в списке (' + all.length + ')');
                sort.text('Порядок: ' + SORTS.filter(function (one) { return one.sort === (object.sort || ''); })[0].title.toLowerCase());
            }

            function redraw() {
                object.focused = 0;

                applyView();
                drawMore();
                toContent();
            }

            find.on('hover:enter', function () {
                if (source.more) return Lampa.Noty.show('Чтобы найти фильм, откройте «Поиск» на первой странице этой медиатеки');

                if (object.filter) {
                    object.filter = '';

                    return redraw();
                }

                ask('Найти в списке', '', function (text) {
                    object.filter = text;

                    redraw();
                });
            });

            sort.on('hover:enter', function () {
                Lampa.Select.show({
                    title: 'Порядок',
                    items: SORTS.map(function (one) {
                        return { title: one.title, sort: one.sort, selected: one.sort === (object.sort || '') };
                    }),
                    onBack: toContent,
                    onSelect: function (choice) {
                        object.sort = choice.sort;

                        redraw();
                    }
                });
            });

            look.on('hover:enter', function () {
                Lampa.Select.show({
                    title: 'Вид',
                    items: Object.keys(VIEWS).map(function (key) {
                        return { title: VIEWS[key], view: key, selected: key === currentView() };
                    }),
                    onBack: toContent,
                    onSelect: function (choice) {
                        Lampa.Storage.set(VIEW_PARAM, choice.view);

                        toContent();
                    }
                });
            });

            find.add(sort).add(look).on('hover:focus', function () {
                last = this;

                scroll.update($(this), true);
            });

            // Искать и сортировать можно только в целом списке
            if (all.length > 20) tools.append(find).append(source.more ? '' : sort);
            if (described) tools.append(look);

            updateTools = label;

        }

        // Следующая часть списка портала
        function loadMore(upto, ahead) {
            wanted = Math.max(wanted, upto);

            if (loading || !source || !source.more) return;

            loading = true;

            var url = source.more;

            load(network, url, function (data) {
                loading = false;

                if (destroyed) return;

                // Список лежит и в кэше: при возврате на экран он будет уже догруженным
                source.items = source.items.concat(data.items);
                source.more  = data.items.length ? data.more : '';

                all   = all.concat(data.items);
                items = items.concat(data.items);

                updateTools();

                // Пока часть шла, пользователь мог долистать до конца нарисованного
                drawMore(wanted);
            }, function (error) {
                loading = false;

                // Запасную часть молча запросим ещё раз, когда до неё дойдут
                if (!destroyed && (!ahead || wanted > items.length)) Lampa.Noty.show(error);
            }, true);
        }

        function drawMore(upto) {
            if (destroyed) return;

            // Докуда рисовать. После догрузки части граница та же, иначе список скачался бы целиком
            var need = upto || drawn + CHUNK;

            if (need > items.length) loadMore(need);
            if (drawn >= items.length || need <= drawn) return reserve();

            favorite_keys = null;

            var from  = drawn;
            var to    = Math.min(items.length, need);
            var added = [];

            for (; drawn < to; drawn++) {
                var card = itemCard(items[drawn], drawn);

                grid.append(card);
                added.push(card[0]);
            }

            // Первую порцию подхватит start(), следующие добавляем в навигацию сами
            var active = Lampa.Activity.active();

            if (from && active && active.activity === self.activity && Lampa.Controller.enabled().name === 'content') {
                Lampa.Controller.collectionAppend($(added));
            }

            reserve();
        }

        // Следующую часть держим наготове, чтобы при прокрутке не ждать сервер
        function reserve() {
            if (items.length - drawn < CHUNK) loadMore(drawn, true);
        }

        function addCard(card) {
            card.on('hover:focus', function () {
                last = card[0];

                homeInfo();
                scroll.update(card, true);
            });

            grid.append(card);
        }

        function tile(title, count) {
            var card = $('<div class="xmlcat-tile selector"><div class="xmlcat-tile__title"></div><div class="xmlcat-tile__count"></div></div>');

            card.find('.xmlcat-tile__title').text(title);
            card.find('.xmlcat-tile__count').text(count || '');

            return card;
        }

        function posterCard(item) {
            var card = $('<div class="xmlcat-card selector"><div class="xmlcat-card__view"><img class="xmlcat-card__img"/></div><div class="xmlcat-card__title"></div><div class="xmlcat-card__year"></div></div>');
            var view = card.find('.xmlcat-card__view');
            var info = details(item);

            card.find('.xmlcat-card__title').text(info.name);
            card.find('.xmlcat-card__year').text(info.year);

            if (info.rating) view.append($('<div class="xmlcat-card__rating"></div>').text(info.rating.toFixed(1)));

            var img = card.find('img')[0];

            img.onload  = function () { view.addClass('xmlcat-card__view--loaded'); };
            img.onerror = function () { img.onerror = null; img.src = './img/img_broken.svg'; };

            if (item.image) img.src = playable(item.image);
            else img.src = './img/img_broken.svg';

            return card;
        }

        // Отдельные серии, сезоны и папки в избранное не кладём: вне своего раздела они непонятны
        function canFavorite(item) {
            return !tiles && !item.search && (described || !!item.stream);
        }

        // Список избранного читаем один раз на порцию карточек, а не на каждую
        function isFavoriteCached(item) {
            if (!favorite_keys) {
                favorite_keys = {};

                getFavorites().forEach(function (one) { favorite_keys[favoriteKey(one)] = true; });
            }

            return !!favorite_keys[favoriteKey(item)];
        }

        // «Боевик (1269)» — число в скобках у папки это количество
        function folderCount(item) {
            return item.folder ? item.title.match(/^(.*\S)\s*\((\d+)\)$/) : null;
        }

        function rowCard(item) {
            var card = $('<div class="xmlcat-row selector"><div class="xmlcat-row__title"></div><div class="xmlcat-row__year"></div><div class="xmlcat-row__rating"></div></div>');
            var d    = details(item);

            var count = tiles ? folderCount(item) : null;

            card.find('.xmlcat-row__title').text(count ? count[1] : d.name);
            card.find('.xmlcat-row__year').text(tiles ? (count ? count[2] : '') : d.year);

            if (tiles) card.find('.xmlcat-row__rating').remove();
            else card.find('.xmlcat-row__rating').text(d.rating ? d.rating.toFixed(1) : '');

            return card;
        }

        function itemCard(item, index) {
            var card;

            if (rows) card = rowCard(item);
            else if (tiles) {
                var count = folderCount(item);

                card = tile(count ? count[1] : item.title, count ? count[2] : '');
            }
            else card = posterCard(item);

            if (item.stream) {
                (rows || tiles ? card : card.find('.xmlcat-card__view')).append(Lampa.Timeline.render(Lampa.Timeline.view(viewHash(item.stream))));
            }

            card.on('hover:focus', function () {
                last = card[0];

                object.focused = index;

                scroll.update(card, true);
                showItem(item);

                if (index > drawn - 14) drawMore();
            });

            // Наведение указателем: описание меняем, а список не прокручиваем
            card.on('hover:hover', function () {
                last = card[0];

                object.focused = index;

                showItem(item);
            });

            card.on('hover:enter', function () {
                object.focused = index;
                last = card[0];

                open(item);
            });

            if (canFavorite(item)) card.toggleClass('xmlcat--favorite', isFavoriteCached(item));

            card.on('hover:long', function () { itemMenu(item, card); });

            return card;
        }

        /* Верхняя панель */

        function showSide(item) {
            var d   = details(item);
            var img = side.find('img')[0];

            var name = d.name;
            var meta = metaLine(d, item.stream);

            if (tiles && item.stream) {
                // Серия: крупно название сериала, под ним сама серия
                var percent = percentOf(item.stream);

                name = heading;
                meta = [d.name, percent ? 'просмотрено ' + percent + '%' : '', meta].filter(Boolean).join('  •  ');
            }
            else if (tiles) {
                var count = folderCount(item);

                if (count) {
                    name = count[1];
                    meta = 'В разделе: ' + count[2];
                }
            }

            // У разделов картинки нет, место под постер не занимаем
            img.style.display = item.image ? '' : 'none';

            side.find('.xmlcat__name').text(name);
            side.find('.xmlcat__meta').text(meta);
            side.find('.xmlcat__people').text([d.director ? 'Режиссёр: ' + d.director : '', d.cast ? 'В ролях: ' + d.cast : ''].filter(Boolean).join('\n'));
            side.find('.xmlcat__full').text(d.text);

            // При быстром пролистывании не грузим постер каждой строки
            clearTimeout(poster_timer);

            img.style.visibility = 'hidden';
            img.onload = function () { img.style.visibility = 'visible'; };

            poster_timer = setTimeout(function () {
                if (item.image) img.src = playable(item.image);
            }, 150);
        }

        function setInfo(name, meta, text) {
            info.find('.xmlcat__name').text(name || '');
            info.find('.xmlcat__meta').text(meta || '');
            info.find('.xmlcat__text').text(text || '');
        }

        function metaLine(d, stream) {
            return [d.added, d.year, d.rating ? 'КП ' + d.rating.toFixed(1) : '', qualityText(stream), d.duration, d.genre, d.country].filter(Boolean).join('  •  ');
        }

        function showItem(item) {
            var d = details(item);

            if (rows) return showSide(item);

            // У папок описания нет — оставляем название раздела
            if (d.text || d.year) setInfo(d.name, metaLine(d, item.stream), d.text);
            else setInfo(heading, item.stream && qualityText(item.stream) ? d.name + '  •  ' + qualityText(item.stream) : '');
        }

        /* Действия */

        function open(item) {
            if (item.adult && Lampa.ParentalControl && Lampa.ParentalControl.enabled && Lampa.ParentalControl.enabled()) {
                return Lampa.ParentalControl.query(function () {
                    toContent();
                    go(item);
                }, toContent);
            }

            go(item);
        }

        function go(item) {
            if (item.stream) play(item);
            else if (item.search) {
                ask('Поиск', '', function (text) {
                    push({ url: withSearch(item.folder, text), title: 'Поиск: ' + text, searching: true, adult: !!object.adult });
                });
            }
            else push({ url: item.folder, title: details(item).name.replace(/\s*\(\d+\)$/, ''), adult: !!(item.adult || object.adult) });
        }

        function play(item) {
            // Соседние фильмы идут в плейлист, только если в настройках выбран переход к следующему.
            // Закрытое паролем само включиться не должно
            startPlayback(item, tiles || afterEnd() === 'next' ? all.filter(function (one) {
                return one.stream && (one === item || !one.adult);
            }) : [item], {
                series: tiles,
                heading: heading,
                url: object.url,
                hidden: object.adult
            });
        }

        function itemMenu(item, card) {
            var d    = details(item);
            var menu = [{ title: item.stream ? 'Смотреть' : 'Открыть', open: true }];

            if (canFavorite(item)) menu.push({ title: isFavorite(item) ? 'Убрать из избранного' : 'В избранное', favorite: true });
            if (d.text || d.cast) menu.push({ title: 'Описание', about: true });
            if (d.year && Lampa.Search && Lampa.Search.open) menu.push({ title: 'Найти в Lampa', subtitle: 'Карточка фильма, трейлеры, похожее', find: true });

            if (item.stream) menu.push({ title: 'Узнать битрейт', subtitle: qualityText(item.stream) || 'Сервер может засчитать это как просмотр', quality: true });
            if (item.stream) menu.push({ title: 'Проверить скорость', subtitle: 'Скачает начало фильма. Сервер может засчитать это как просмотр', speed: true });
            if (item.stream && Lampa.Timeline.view(viewHash(item.stream)).percent) menu.push({ title: 'Сбросить отметку просмотра', reset: true });

            Lampa.Select.show({
                title: d.name,
                items: menu,
                onBack: toContent,
                onSelect: function (action) {
                    toContent();

                    if (action.open) open(item);
                    if (action.about) about(item);
                    if (action.quality) askQuality(item);
                    if (action.speed) askSpeed(item);
                    if (action.favorite) {
                        var added = toggleFavorite(item);

                        card.toggleClass('xmlcat--favorite', added);

                        Lampa.Noty.show(added ? 'Добавлено в избранное' : 'Убрано из избранного');

                        if (object.favorites) {
                            object.focused = Math.max(0, (object.focused || 0) - 1);

                            reload();
                        }
                    }
                    if (action.find) Lampa.Search.open({ input: d.name });
                    if (action.reset) Lampa.Timeline.update({ hash: viewHash(item.stream), percent: 0, time: 0, duration: 0 });
                }
            });
        }

        function askQuality(item) {
            var hash = viewHash(item.stream);

            function done(found, reason) {
                if (destroyed) return;
                if (!found) return Lampa.Noty.show('Сервер не сообщил битрейт: ' + reason);

                saveQuality(hash, found.width, found.height, found.bitrate);

                Lampa.Noty.show(details(item).name + ': ' + qualityText(item.stream));

                showItem(item);
            }

            // Уже известный битрейт второй раз не спрашиваем
            if ((findQuality(hash) || [])[3]) return Lampa.Noty.show(details(item).name + ': ' + qualityText(item.stream));

            network.timeout(15000);
            network.native(playable(item.stream), function (text) {
                done(parseMaster(text, item.stream), /#EXT-X-STREAM-INF/.test(text) ? 'похоже, превышен лимит одновременных просмотров' : 'в ответе его нет');
            }, function (xhr) {
                done(null, xhr && xhr.status ? 'ошибка ' + xhr.status : 'нет ответа');
            }, false, { dataType: 'text' });
        }

        function askSpeed(item) {
            var cancel = checkSpeed(item.stream, function (found, reason) {
                Lampa.Loading.stop();

                if (destroyed) return;
                // Окном, а не короткой подсказкой: текст нужно успеть прочитать или снять на фото
                if (!found) return showText(item.title, ['Проверка не удалась.', reason, list_time ? 'Последний список загружен за ' + seconds(list_time) : '']);

                showText(item.title, speedReport(found));
            });

            Lampa.Loading.start(function () {
                cancel();

                Lampa.Loading.stop();
            }, 'Проверяю скорость, до 30 секунд');
        }

        function about(item) {
            var d = details(item);

            showText(item.title, [metaLine(d, item.stream), d.director ? 'Режиссёр: ' + d.director : '', d.cast ? 'В ролях: ' + d.cast : '', d.text]);
        }

        function showText(title, lines) {
            var body = $('<div class="xmlcat-about"></div>');

            lines.forEach(function (line) {
                if (line) body.append($('<p></p>').text(line));
            });

            Lampa.Modal.open({
                title: '',
                html: body,
                size: 'medium',
                onBack: function () {
                    Lampa.Modal.close();
                    toContent();
                }
            });

            // Название из источника вставляем текстом, а не разметкой
            body.prepend($('<div class="xmlcat-about__name"></div>').text(title));
        }

        /* Жизненный цикл */

        this.start = function () {
            var active = Lampa.Activity.active();

            if (active && active.activity !== this.activity) return;

            if (empty) return empty.start();

            Lampa.Controller.add('content', {
                link: this,
                invisible: true,
                toggle: function () {
                    // Вид могли сменить кнопкой, в настройках или на другом экране
                    if (all.length && view !== currentView()) layout();

                    onToggle();

                    Lampa.Controller.collectionSet(scroll.render());
                    Lampa.Controller.collectionFocus(last && $.contains(html[0], last) ? last : recent.find('.selector')[0] || grid.find('.selector')[0] || false, scroll.render());
                },
                left: function () {
                    if (Navigator.canmove('left')) Navigator.move('left');
                    else Lampa.Controller.toggle('menu');
                },
                right: function () { Navigator.move('right'); },
                up: function () {
                    if (Navigator.canmove('up')) Navigator.move('up');
                    else Lampa.Controller.toggle('head');
                },
                down: function () {
                    if (Navigator.canmove('down')) Navigator.move('down');
                },
                back: function () { Lampa.Activity.backward(); }
            });

            Lampa.Controller.toggle('content');
        };

        this.pause = function () {};
        this.stop  = function () {};

        this.render = function (js) {
            return js ? html[0] : html;
        };

        this.destroy = function () {
            destroyed = true;

            if (cancelNews) cancelNews();

            clearTimeout(poster_timer);
            network.clear();
            scroll.destroy();
            html.remove();

            all = items = [];
        };
    }

    /* ---------- Стили ---------- */

    // Фон проявляется те же 0,3 с, что и экраны Lampa: мгновенное включение видно как вспышка
    var CSS =
        '.xmlcat-backdrop{position:fixed;top:0;left:0;right:0;bottom:0;opacity:0;visibility:hidden;-webkit-transition:opacity .3s,visibility .3s;transition:opacity .3s,visibility .3s}' +
        '.xmlcat-backdrop--on.xmlcat-backdrop--here{opacity:1;visibility:visible}' +
        '.xmlcat__info{padding:1.2em 1.5em 1em;height:10.6em;overflow:hidden;box-sizing:border-box}' +
        '.xmlcat__info--short{height:6.4em}' +
        '.xmlcat__name{font-size:2em;font-weight:600;line-height:1.2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
        '.xmlcat__meta{margin-top:.4em;opacity:.7;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
        '.xmlcat__meta:empty{display:none}' +
        '.xmlcat__text{margin-top:.5em;font-size:1.1em;line-height:1.35;max-width:62em;overflow:hidden;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical}' +
        '.xmlcat__panes{display:-webkit-box;display:-webkit-flex;display:flex}' +
        '.xmlcat__panes>.scroll{width:100%;-webkit-flex-shrink:0;flex-shrink:0}' +
        '.xmlcat__side{display:none}' +
        '.xmlcat--rows .xmlcat__info{display:none}' +
        '.xmlcat--rows .xmlcat__panes>.scroll{width:44%}' +
        '.xmlcat--rows .xmlcat__grid{display:block;padding:.3em 1.5em 2em}' +
        '.xmlcat--rows .xmlcat__side{display:block;width:56%;padding:1.5em 2em 0 1em;box-sizing:border-box}' +
        '.xmlcat__poster{float:left;width:15em;height:21.75em;object-fit:cover;border-radius:.8em;margin-right:1.8em;background:rgba(255,255,255,.08)}' +
        '.xmlcat__about{overflow:hidden}' +
        '.xmlcat__side .xmlcat__name,.xmlcat__side .xmlcat__meta{white-space:normal}' +
        '.xmlcat__side .xmlcat__meta{font-size:1.1em;line-height:1.4}' +
        '.xmlcat__people{margin-top:.8em;line-height:1.45;opacity:.7;white-space:pre-line;max-height:8.7em;overflow:hidden}' +
        '.xmlcat__full{margin-top:.9em;font-size:1.2em;line-height:1.45;max-height:17.4em;overflow:hidden}' +
        '.xmlcat-row{position:relative;display:-webkit-box;display:-webkit-flex;display:flex;-webkit-align-items:center;align-items:center;padding:.75em 1em;margin-bottom:.3em;border-radius:.6em}' +
        '.xmlcat-row.focus{background:#fff;color:#000}' +
        '.xmlcat-row__title{font-size:1.25em;line-height:1.25;-webkit-flex:1;flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
        '.xmlcat-row__year{margin-left:1em;opacity:.6}' +
        '.xmlcat-row__rating{margin-left:1em;width:2em;text-align:right;font-weight:600}' +
        '.xmlcat-row .time-line{position:absolute;left:1em;right:1em;bottom:.2em}' +
        '.xmlcat-row.focus .time-line{background:rgba(0,0,0,.2)}' +
        '.xmlcat-row.focus .time-line>div{background:#000}' +
        '.xmlcat__grid--big .xmlcat-card{width:20%}' +
        '.xmlcat__tools{padding:.3em 1.5em 0;display:-webkit-box;display:-webkit-flex;display:flex;-webkit-flex-wrap:wrap;flex-wrap:wrap}' +
        '.xmlcat__tools:empty{display:none}' +
        '.xmlcat__button{padding:.6em 1em;margin:0 .8em .8em 0;border-radius:.6em;background:rgba(255,255,255,.12)}' +
        '.xmlcat__button.focus{background:#fff;color:#000}' +
        '.xmlcat__grid{padding:.5em .75em 2em;display:-webkit-box;display:-webkit-flex;display:flex;-webkit-flex-wrap:wrap;flex-wrap:wrap}' +
        '.xmlcat__heading{padding:1em 1.15em .2em;font-size:1.3em;font-weight:600}' +
        '.xmlcat__none{padding:1em .75em;font-size:1.3em;opacity:.7}' +
        '.xmlcat-card{width:14.28%;padding:0 .75em 1.5em;box-sizing:border-box}' +
        '.xmlcat-card__view{position:relative;padding-bottom:145%;border-radius:.8em;background:rgba(255,255,255,.08)}' +
        '.xmlcat-card__img{position:absolute;top:0;left:0;width:100%;height:100%;object-fit:cover;border-radius:.8em;opacity:0}' +
        '.xmlcat-card__view--loaded .xmlcat-card__img{opacity:1}' +
        '.xmlcat-card.focus .xmlcat-card__view:after{content:"";position:absolute;top:-.4em;left:-.4em;right:-.4em;bottom:-.4em;border:.25em solid #fff;border-radius:1.1em}' +
        '.xmlcat-card__rating{position:absolute;right:.5em;top:.5em;padding:.15em .45em;border-radius:.4em;background:rgba(0,0,0,.7);font-weight:600}' +
        '.xmlcat-card .time-line{position:absolute;left:.6em;right:.6em;bottom:.6em}' +
        '.xmlcat-card.xmlcat--favorite .xmlcat-card__view:before{content:"\\2665";position:absolute;z-index:1;left:.4em;top:.4em;padding:.1em .4em;border-radius:.4em;background:rgba(0,0,0,.7);color:#ff5a6e;font-size:1.1em}' +
        '.xmlcat-row.xmlcat--favorite .xmlcat-row__title:before{content:"\\2665";margin-right:.5em;color:#ff5a6e}' +
        '.xmlcat-card__title{margin-top:.7em;font-size:1.1em;line-height:1.25;max-height:2.5em;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}' +
        '.xmlcat-card__year{margin-top:.2em;opacity:.6}' +
        '.xmlcat-tile{position:relative;width:31.3%;margin:0 1% 1.2em;padding:1.3em 1.2em;box-sizing:border-box;border-radius:.8em;background:rgba(255,255,255,.1);display:-webkit-box;display:-webkit-flex;display:flex;-webkit-align-items:center;align-items:center}' +
        '.xmlcat__grid--lines .xmlcat-tile{width:98%;margin-bottom:.4em;padding-top:.8em;padding-bottom:.8em}' +
        '.xmlcat-tile.focus{background:#fff;color:#000}' +
        '.xmlcat-tile__title{font-size:1.3em;line-height:1.25;-webkit-flex:1;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis}' +
        '.xmlcat-tile__count{margin-left:.8em;font-size:1.1em;opacity:.6}' +
        '.xmlcat-tile .time-line{position:absolute;left:1.2em;right:1.2em;bottom:.5em}' +
        '.xmlcat-tile.focus .time-line{background:rgba(0,0,0,.2)}' +
        '.xmlcat-tile.focus .time-line>div{background:#000}' +
        '.xmlcat-about{font-size:1.2em;line-height:1.5}' +
        '.xmlcat-about__name{font-size:1.5em;font-weight:600}' +
        '@media screen and (max-width:767px){' +
            '.xmlcat__info{height:auto;padding-bottom:.6em}.xmlcat__text{-webkit-line-clamp:2}' +
            '.xmlcat--rows .xmlcat__panes>.scroll{width:100%}.xmlcat--rows .xmlcat__side{display:none}.xmlcat__grid--big .xmlcat-card{width:50%}' +
            '.xmlcat-card{width:33.33%}.xmlcat-tile{width:98%}' +
        '}';

    /* ---------- Запуск ---------- */

    function init() {
        $('head').append($('<style></style>').text(CSS));

        initBackdrop();
        addGlobalSearch();

        // До 1.5.1 здесь копился ложный битрейт, который сообщал плеер
        try { window.localStorage.removeItem('xml_catalog_quality'); }
        catch (e) {}

        var button = $('<li class="menu__item selector"><div class="menu__ico">' + ICON + '</div><div class="menu__text">' + NAME + '</div></li>');

        button.on('hover:enter', function () {
            push({ url: '', title: NAME });
        });

        $('.menu .menu__list').eq(0).append(button);
    }

    Lampa.Manifest.plugins = {
        type: 'plugin',
        version: VERSION,
        name: NAME,
        description: 'Каталоги из XML-плейлистов ForkPlayer',
        component: COMPONENT
    };

    Lampa.Component.add(COMPONENT, Component);

    guardRestore();

    Lampa.Player.listener.follow('start', onPlayerStart);
    Lampa.Player.listener.follow('destroy', onPlayerDestroy);
    if (Lampa.PlayerVideo) Lampa.PlayerVideo.listener.follow('timeupdate', onPlayerTime);
    if (Lampa.PlayerVideo && Lampa.PlayerPlaylist) guardEnd();

    Lampa.SettingsApi.addComponent({ component: COMPONENT, name: NAME, icon: ICON });

    Lampa.SettingsApi.addParam({
        component: COMPONENT,
        param: { name: VIEW_PARAM, type: 'select', values: VIEWS, 'default': 'grid' },
        field: { name: 'Вид списка', description: 'Как показывать фильмы и сериалы в каталоге' }
    });

    Lampa.SettingsApi.addParam({
        component: COMPONENT,
        param: { name: COLOR_PARAM, type: 'select', values: COLORS, 'default': 'blue' },
        field: { name: 'Цвет фона', description: 'Только на экранах каталога' }
    });

    Lampa.SettingsApi.addParam({
        component: COMPONENT,
        param: { name: END_PARAM, type: 'select', values: ENDS, 'default': 'series' },
        field: { name: 'Когда видео закончилось', description: 'Действует со следующего запуска фильма из каталога' }
    });

    if (window.appready) init();
    else {
        Lampa.Listener.follow('app', function (e) {
            if (e.type === 'ready') init();
        });
    }
})();
