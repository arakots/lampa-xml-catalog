# Lampac Пуск 2.0.0

Приложение для Android (arm64, от 8.0): ставит и запускает сервер [Lampac NextGen](https://github.com/lampac-nextgen/lampac) прямо на телефоне, без Termux и root.
Самого Lampac в APK нет, приложение скачивает его с GitHub при установке.

SHA-256: `291898ca3559c4e36b35c2c1b140a93b587be1f9de9c298a79464bacb834c314`

Внутри есть программы из пакетов Termux без изменений: proot 5.1.107.106 (GPL-2.0), libtalloc 2.6.0 и libandroid-shmem 0.7.
Исходники: [termux/proot](https://github.com/termux/proot), [talloc](https://talloc.samba.org), [termux/libandroid-shmem](https://github.com/termux/libandroid-shmem),
сборка — [termux-packages](https://github.com/termux/termux-packages).
