# Lampac Пуск 2.1.0

Приложение для Android (arm64, от 8.0): ставит и запускает сервер [Lampac NextGen](https://github.com/lampac-nextgen/lampac) прямо на телефоне, без Termux и root.
Может поставить и [TorrServer](https://github.com/YouROK/TorrServer) с GStreamer: звук DTS и AC3 становится стерео AAC, видео не пережимается.
В Lampa впишите адрес `http://IP-телефона:8091` и включите в настройках TorrServer «Транскодирование».

Самих серверов в APK нет, приложение скачивает их с GitHub при установке. Они не защищены паролем: не открывайте порты 9118 и 8091 в интернет.

SHA-256: `dddfb76d0c172d701938da8b166c23473020a6776b5f96a2366ef1bfe96268db`

Внутри есть программы из пакетов Termux без изменений: proot 5.1.107.106 (GPL-2.0), libtalloc 2.6.0 и libandroid-shmem 0.7.
Исходники: [termux/proot](https://github.com/termux/proot), [talloc](https://talloc.samba.org), [termux/libandroid-shmem](https://github.com/termux/libandroid-shmem),
сборка — [termux-packages](https://github.com/termux/termux-packages).
