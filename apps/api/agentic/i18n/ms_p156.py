"""P156: upload size limits per person, and sorting files by the person's own instructions."""

MS_P156 = {
    # P159: the report tools' labels.
    "Find the files to use": "Cari fail yang berkaitan",
    "Make a report": "Buat laporan",
    # P158: Sign-in and usage: Microsoft 365 bindings and the email type filters.
    "Change your own Microsoft 365 accounts on the Microsoft 365 page.": (
        "Tukar akaun Microsoft 365 anda sendiri di halaman Microsoft 365."
    ),
    "That Microsoft account is not theirs.": "Akaun Microsoft itu bukan milik mereka.",
    "Email domain": "Domain e-mel",
    "Email type": "Jenis e-mel",
    "Work email": "E-mel kerja",
    "Microsoft 365 accounts": "Akaun Microsoft 365",
    "Microsoft 365 accounts to reconnect": "Akaun Microsoft 365 untuk disambung semula",
    "Personal email": "E-mel peribadi",
    "Company email": "E-mel syarikat",
    "Sign-in email": "E-mel log masuk",
    "Microsoft 365": "Microsoft 365",
    "Has accounts": "Ada akaun",
    "Needs reconnecting": "Perlu disambung semula",
    "Not set": "Belum ditetapkan",
    # P168: shared mailboxes and Copilot on a work account; an account with no mailbox
    "Shared mailboxes and Microsoft 365 Copilot need a work account. Add your work account "
    "first (Add another Microsoft account), then allow them on it.": (
        "Peti mel kongsi dan Microsoft 365 Copilot memerlukan akaun kerja. Tambah akaun kerja "
        "anda dahulu (Tambah akaun Microsoft lain), kemudian benarkannya pada akaun itu."
    ),
    "Microsoft says this account has no mailbox (no Exchange Online licence, or the mailbox was "
    "removed). Ask IT to give it an Exchange Online licence, or connect the account that has the "
    "mailbox.": (
        "Microsoft menyatakan akaun ini tiada peti mel (tiada lesen Exchange Online, atau peti mel "
        "telah dibuang). Minta IT memberi lesen Exchange Online, atau sambungkan akaun yang "
        "mempunyai peti mel."
    ),
    # P170: pay, From the Library, Library units and Unit HOD, contribution lock
    "Only the person, and people who manage members (owners, admins, management and HR), see "
    "someone's pay.": (
        "Hanya orang itu sendiri, dan mereka yang mengurus ahli (pemilik, pentadbir, pengurusan "
        "dan HR), boleh melihat gaji seseorang."
    ),
    "Only an owner sees an owner's pay.": "Hanya pemilik boleh melihat gaji pemilik.",
    "Nobody changes their own pay. Ask HR or an admin.": (
        "Tiada siapa boleh mengubah gaji sendiri. Minta HR atau pentadbir."
    ),
    "Only people who manage members (owners, admins, management and HR) change pay.": (
        "Hanya mereka yang mengurus ahli (pemilik, pentadbir, pengurusan dan HR) boleh mengubah "
        "gaji."
    ),
    "That Library file is not here.": "Fail Pustaka itu tiada di sini.",
    "Say which Library file the lines came from.": (
        "Nyatakan fail Pustaka mana asal baris-baris itu."
    ),
    "That pay line is gone.": "Baris gaji itu sudah tiada.",
    "Give the file's name.": "Berikan nama fail.",
    "No table or text could be read from this file.": (
        "Tiada jadual atau teks dapat dibaca daripada fail ini."
    ),
    "Say which files: a topic, words, kinds or a folder.": (
        "Nyatakan fail yang mana: topik, perkataan, jenis atau folder."
    ),
    "That file is not there.": "Fail itu tiada.",
    "That file is not set aside.": "Fail itu tidak diketepikan.",
    "Processed and LOCKED in Prima Contribution files: view, download and submit only. NOT "
    "submitted to KWSP or PERKESO.": (
        "Telah diproses dan DIKUNCI dalam Fail caruman Prima: lihat, muat turun dan hantar "
        "sahaja. BELUM dihantar ke KWSP atau PERKESO."
    ),
    "Files are no longer held back.": "Fail tidak lagi ditahan.",
    "Only owners, admins, management, HR or their own manager see this.": (
        "Hanya pemilik, pentadbir, pengurusan, HR atau pengurus mereka sendiri boleh melihat ini."
    ),
    "Unit HOD": "Ketua Unit",
    "Warehouse Inventory": "Inventori Gudang",
    "Asset Prisma": "Aset Prisma",
    "Logistic": "Logistik",
    "AP Administrator": "Pentadbir AP",
    "Heads one or more Library units: their documents only.": (
        "Mengetuai satu atau lebih unit Pustaka: dokumen unit itu sahaja."
    ),
    # P171: OneDrive links and deleting a folder with everything in it
    "This is a personal OneDrive link (onedrive.live.com or 1drv.ms). Your work Microsoft 365 "
    "sign-in cannot open it. Connect your personal Microsoft account (Outlook.com, Hotmail or "
    "Live) and allow OneDrive, then paste the link again.": (
        "Ini pautan OneDrive peribadi (onedrive.live.com atau 1drv.ms). Log masuk Microsoft 365 "
        "kerja anda tidak dapat membukanya. Sambungkan akaun Microsoft peribadi anda "
        "(Outlook.com, Hotmail atau Live) dan benarkan OneDrive, kemudian tampal pautan itu "
        "semula."
    ),
    "Personal OneDrive needs a personal Microsoft account, and personal Microsoft accounts are "
    "switched off here. An owner turns them on in Settings, Microsoft 365. Or share the folder "
    "to your work account and link it from there.": (
        "OneDrive peribadi memerlukan akaun Microsoft peribadi, dan akaun Microsoft peribadi "
        "dimatikan di sini. Pemilik menghidupkannya di Tetapan, Microsoft 365. Atau kongsi "
        "folder itu ke akaun kerja anda dan pautkannya dari sana."
    ),
    "{name} needs to connect their personal Microsoft account again and allow OneDrive, then "
    "sync again.": (
        "{name} perlu menyambung semula akaun Microsoft peribadinya dan membenarkan OneDrive, "
        "kemudian segerakkan semula."
    ),
    "Nothing was deleted. {n} files in this folder are not yours to delete: {names}, and "
    "{hidden} more you cannot see. Ask whoever manages them, or move your own files out "
    "instead.": (
        "Tiada apa-apa yang dipadam. {n} fail dalam folder ini bukan milik anda untuk dipadam: "
        "{names}, dan {hidden} lagi yang anda tidak dapat lihat. Minta pengurusnya, atau alihkan "
        "fail anda sendiri keluar."
    ),
    "Nothing was deleted. {n} files in this folder are not yours to delete: {names}. Ask "
    "whoever manages them, or move your own files out instead.": (
        "Tiada apa-apa yang dipadam. {n} fail dalam folder ini bukan milik anda untuk dipadam: "
        "{names}. Minta pengurusnya, atau alihkan fail anda sendiri keluar."
    ),
    "Nothing was deleted. This folder holds {hidden} files you cannot see, so it cannot be "
    "deleted with everything in it. Ask whoever manages them.": (
        "Tiada apa-apa yang dipadam. Folder ini mengandungi {hidden} fail yang anda tidak dapat "
        "lihat, jadi ia tidak boleh dipadam bersama semua kandungannya. Minta pengurusnya."
    ),
    # P169: dashboard reports of any kind
    "Dashboard report (one page)": "Laporan papan pemuka (satu halaman)",
    # P167: the guard attendance report from JA's files
    "Guard attendance report from JA files": "Laporan kehadiran pengawal daripada fail JA",
    # P165: SharePoint lists in the Library
    "That SharePoint list was not found, or you cannot open it.": (
        "Senarai SharePoint itu tidak dijumpai, atau anda tidak boleh membukanya."
    ),
    "Microsoft did not say which list that link opens.": (
        "Microsoft tidak menyatakan senarai mana yang dibuka oleh pautan itu."
    ),
    "SharePoint says this list is gone, or {name} can no longer open it. Check the list, or "
    "disconnect it.": (
        "SharePoint menyatakan senarai ini sudah tiada, atau {name} tidak lagi boleh membukanya. "
        "Semak senarai itu, atau putuskan sambungannya."
    ),
    # P163: shared mailboxes under a person's own Microsoft 365 sign-in
    "That shared mailbox is not added to your account here.": (
        "Peti mel kongsi itu belum ditambah ke akaun anda di sini."
    ),
    "Allow shared mailboxes first: Microsoft asks you once to let this app open the shared "
    "mailboxes you were given.": (
        "Benarkan peti mel kongsi dahulu: Microsoft akan bertanya sekali untuk membenarkan "
        "aplikasi ini membuka peti mel kongsi yang diberikan kepada anda."
    ),
    "That is this account's own mailbox.": "Itu peti mel akaun ini sendiri.",
    "At most {n} shared mailboxes per account.": (
        "Paling banyak {n} peti mel kongsi bagi setiap akaun."
    ),
    "{me} cannot open {address}. In Exchange, the mailbox must give {me} Full Access (an admin "
    "does this in the Microsoft 365 admin centre: Teams & groups > Shared mailboxes > Members). "
    "It can take up to an hour to work after it is given.": (
        "{me} tidak dapat membuka {address}. Dalam Exchange, peti mel itu mesti memberi {me} Akses "
        "Penuh (admin melakukannya di pusat pentadbir Microsoft 365: Teams & groups > Shared "
        "mailboxes > Members). Ia boleh mengambil masa sehingga sejam untuk berfungsi selepas "
        "diberikan."
    ),
    "You can read {address} but not send as it yet. An admin gives you Send As (Microsoft 365 "
    "admin centre: Teams & groups > Shared mailboxes > {address} > Send as).": (
        "Anda boleh membaca {address} tetapi belum boleh menghantar sebagai peti mel itu. Admin "
        "perlu memberi anda Send As (pusat pentadbir Microsoft 365: Teams & groups > Shared "
        "mailboxes > {address} > Send as)."
    ),
    "Shared mailboxes were not allowed. Your Microsoft 365 admin can grant Mail.ReadWrite.Shared "
    "and Mail.Send.Shared to this app (Azure portal > App registrations > API permissions > Grant "
    "admin consent). Your own mail keeps working.": (
        "Peti mel kongsi tidak dibenarkan. Admin Microsoft 365 anda boleh memberi "
        "Mail.ReadWrite.Shared dan Mail.Send.Shared kepada aplikasi ini (Azure portal > App "
        "registrations > API permissions > Grant admin consent). Mel anda sendiri terus berfungsi."
    ),
    # P161: the Microsoft 365 accounts people bound, by domain and account
    "Shared with others": "Dikongsi dengan orang lain",
    "Microsoft 365 accounts bound": "Akaun Microsoft 365 yang diikat",
    "Shares an account with others": "Berkongsi akaun dengan orang lain",
    "Microsoft 365 account domain": "Domain akaun Microsoft 365",
    "Microsoft 365 account": "Akaun Microsoft 365",
    # P155: the sign-in log of someone no longer here; the attendance tool's label.
    "No such member.": "Tiada ahli sedemikian.",
    "Attendance summary from Prima": "Ringkasan kehadiran daripada Prima",
    "Files can be up to {mb} MB for you. Ask an owner or admin to raise your upload limit.": (
        "Fail anda boleh sehingga {mb} MB. Minta pemilik atau pentadbir menaikkan "
        "had muat naik anda."
    ),
    "You cannot change your own upload limit. Ask an owner.": (
        "Anda tidak boleh menukar had muat naik anda sendiri. Minta pemilik."
    ),
    "Pick the files to sort, or a folder of a company.": (
        "Pilih fail untuk disusun, atau folder sesebuah syarikat."
    ),
    "Sort up to {n} files at a time.": "Susun sehingga {n} fail pada satu masa.",
    "There are no files here you can move.": "Tiada fail di sini yang boleh anda alihkan.",
    "These files are in different companies. Sort one company at a time.": (
        "Fail-fail ini dalam syarikat berlainan. Susun satu syarikat pada satu masa."
    ),
    "Say how the files should be sorted.": "Nyatakan bagaimana fail perlu disusun.",
    "The AI is not available right now, so these files cannot be sorted by your instructions. "
    "Try again in a few minutes.": (
        "AI tidak tersedia sekarang, jadi fail ini tidak dapat disusun mengikut arahan anda. "
        "Cuba lagi dalam beberapa minit."
    ),
    # P159: deleting a folder with its files, and who reviews files uploaded for a company.
    "This folder cannot be deleted with everything in it.": (
        "Folder ini tidak boleh dipadam bersama semua kandungannya."
    ),
    "This folder changed since you looked: it now holds {n} files. Check it, then "
    "delete it again.": (
        "Folder ini telah berubah sejak anda melihatnya: kini ia mengandungi {n} fail. "
        "Semak semula, kemudian padam sekali lagi."
    ),
    "This folder holds more than {n} files. Delete its sub-folders first.": (
        "Folder ini mengandungi lebih daripada {n} fail. Padam sub-foldernya dahulu."
    ),
    "Only this company's heads of department, its managers, owners and global admins "
    "choose who reviews its files.": (
        "Hanya ketua jabatan syarikat ini, pengurusnya, pemilik dan pentadbir global yang "
        "memilih siapa menyemak failnya."
    ),
    "Pick people who work in {company}.": "Pilih orang yang bekerja di {company}.",
    "Pick companies this member works in.": "Pilih syarikat tempat ahli ini bekerja.",
    "A company can have up to {n} reviewers.": (
        "Sesebuah syarikat boleh mempunyai sehingga {n} penyemak."
    ),
    # P159: custom roles (api/routers/custom_roles.py, org/held.py).
    "Only owners and global admins change custom roles.": (
        "Hanya pemilik dan pentadbir global boleh menukar peranan tersuai."
    ),
    "That custom role is not here.": "Peranan tersuai itu tiada di sini.",
    "Give the role a name.": "Beri nama kepada peranan itu.",
    "A custom role cannot be built on the owner role.": (
        "Peranan tersuai tidak boleh dibina atas peranan pemilik."
    ),
    "These permissions cannot be given or taken: {names}.": (
        "Kebenaran ini tidak boleh diberi atau ditarik: {names}."
    ),
    "You can give only the permissions you have yourself.": (
        "Anda hanya boleh memberi kebenaran yang anda sendiri ada."
    ),
    "A workspace can have up to {n} custom roles.": (
        "Satu ruang kerja boleh ada sehingga {n} peranan tersuai."
    ),
    "A custom role with that name is here already.": (
        "Peranan tersuai dengan nama itu sudah ada di sini."
    ),
    "Pick another role for the people who follow this one.": (
        "Pilih peranan lain untuk orang yang mengikut peranan ini."
    ),
    "Owners always have everything, so they follow no custom role.": (
        "Pemilik sentiasa ada semua akses, jadi mereka tidak mengikut peranan tersuai."
    ),
    "Change the custom role {name} follows": "Tukar peranan tersuai yang diikut oleh {name}",
    "Add the custom role {role}": "Tambah peranan tersuai {role}",
    "Change the custom role {role}": "Tukar peranan tersuai {role}",
    "Delete a custom role": "Padam satu peranan tersuai",
    # P160: a link sent by someone whose Microsoft 365 is blocked
    "This link was sent by someone whose Microsoft 365 is blocked, so it opens with your "
    "sign-in. Connect your Microsoft 365 (with SharePoint allowed) on the Library's Guidelines "
    "tab, then approve again.": (
        "Pautan ini dihantar oleh seseorang yang Microsoft 365nya disekat, jadi ia dibuka dengan "
        "log masuk anda. Sambungkan Microsoft 365 anda (dengan SharePoint dibenarkan) di tab "
        "Garis Panduan dalam Perpustakaan, kemudian luluskan semula."
    ),
    "Your Microsoft account cannot open that link. Ask the sender to share the folder with "
    "you, or decline it.": (
        "Akaun Microsoft anda tidak dapat membuka pautan itu. Minta penghantar berkongsi folder "
        "itu dengan anda, atau tolaknya."
    ),
    "That link opens a file the Library cannot read. Decline it and ask for the folder.": (
        "Pautan itu membuka fail yang tidak dapat dibaca oleh Perpustakaan. Tolaknya dan minta "
        "folder itu."
    ),
    "SharePoint link": "Pautan SharePoint",
    "OneDrive link": "Pautan OneDrive",
}
