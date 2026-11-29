"""Client and supplier paperwork: quotation, invoice, purchase order, delivery order.

Corporate layout (the pattern of well-designed open-source invoice templates, e.g. the
Typst "invoice-maker" and the classic HTML/CSS print invoices): the company colour as a band,
the document's name large on the right with its number, the party on the left and the
document's details in a tinted box on the right, an item table with a coloured header row,
right-aligned money, a totals block with the total highlighted, amount in words, then terms
or payment details in a callout and signature boxes.
"""

from . import model as M
from .common import Ctx, attention, compute, items_table, party, words
from .spec import F, Kind


def _doc(c: Ctx, en: str, ms: str, number: str) -> M.Doc:
    title = c.L(en, ms)
    return M.Doc(title=f"{title} {number}".strip(), theme=c.theme, lang=c.lang, brand=c.brand,
                 big_title=title, big_number=number, running=title, ref=number)  # fmt: skip


def _party_lines(c: Ctx, key: str) -> list[str]:
    v = c.f.get(key)
    lines = party(v)
    att = attention(v)
    if att:
        lines.append(c.L(f"Attn: {att}", f"u.p.: {att}"))
    return lines


def _no(c: Ctx) -> str:
    return c.s("number") or c.s("ref") or c.number


def build_quotation(c: Ctx) -> M.Doc:
    no = _no(c)
    d = _doc(c, "Quotation", "Sebut Harga", no)
    meta = [(c.L("Quotation No.", "No. Sebut Harga"), no), (c.L("Date", "Tarikh"),
            c.date("date", True))]  # fmt: skip
    valid = c.date("valid_until") or (c.L(f"{c.s('validity_days')} days", f"{c.s('validity_days')}"
                                          " hari") if c.s("validity_days") else "")  # fmt: skip
    if valid:
        meta.append((c.L("Valid until", "Sah sehingga"), valid))
    if c.s("their_ref"):
        meta.append((c.L("Your Ref.", "Ruj. Tuan"), c.s("their_ref")))
    if c.s("prepared_by"):
        meta.append((c.L("Prepared by", "Disediakan oleh"), c.s("prepared_by")))
    d.add(M.Parties(c.L("Quotation for", "Sebut harga untuk"), _party_lines(c, "client"), meta))
    if c.s("subject"):
        d.add(M.Subject(c.s("subject")))
    if c.s("intro"):
        d.add(M.Para(c.s("intro")))
    m = compute(c)
    d.add(items_table(c, m))
    d.add(M.Para(f"**{c.L('Amount in words', 'Amaun dalam perkataan')}:** {words(c, m.total)}",
                 align="left", space=4))  # fmt: skip
    terms = c.items("terms")
    if c.brand and c.brand.payment_terms and not terms:
        terms = [c.L(f"Payment terms: {c.brand.payment_terms}",
                     f"Terma bayaran: {c.brand.payment_terms}")]  # fmt: skip
    if c.s("delivery"):
        terms.append(c.L(f"Delivery: {c.s('delivery')}", f"Penghantaran: {c.s('delivery')}"))
    if terms:
        d.add(M.Heading(c.L("Terms & conditions", "Terma & syarat"), 3), M.Bullets(terms))
    if c.s("notes"):
        d.add(M.Note(c.s("notes"), c.L("Notes", "Catatan")))
    d.add(
        M.Spacer(2),
        M.SignBoxes(
            [
                c.L(f"For {c.company()}", f"Bagi pihak {c.company()}"),
                c.L("Accepted by (client)", "Diterima oleh (pelanggan)"),
            ]
        ),
    )
    return d


def build_invoice(c: Ctx) -> M.Doc:
    no = _no(c)
    d = _doc(c, "Invoice", "Invois", no)
    meta = [(c.L("Invoice No.", "No. Invois"), no), (c.L("Date", "Tarikh"),
            c.date("date", True))]  # fmt: skip
    if c.date("due_date"):
        meta.append((c.L("Due date", "Tarikh akhir"), c.date("due_date")))
    if c.s("po_ref"):
        meta.append((c.L("Your PO No.", "No. PO Tuan"), c.s("po_ref")))
    if c.s("do_ref"):
        meta.append((c.L("DO No.", "No. DO"), c.s("do_ref")))
    terms = c.s("terms") or (c.brand.payment_terms if c.brand else "")
    if terms:
        meta.append((c.L("Terms", "Terma"), terms))
    ship = _party_lines(c, "ship_to")
    d.add(M.Parties(c.L("Bill to", "Bil kepada"), _party_lines(c, "client"), meta,
                    c.L("Ship to", "Hantar kepada") if ship else "", ship))  # fmt: skip
    m = compute(c)
    d.add(items_table(c, m))
    d.add(M.Para(f"**{c.L('Amount in words', 'Amaun dalam perkataan')}:** {words(c, m.total)}",
                 align="left", space=4))  # fmt: skip
    b = c.brand
    if b and (b.bank_account or b.bank_name):
        pay = c.L(
            f"Please pay by bank transfer to **{b.bank_holder or b.name}**\n{b.bank_name}, "
            f"account no. **{b.bank_account}**\nQuote invoice no. **{no}** as the reference.",
            f"Sila buat bayaran melalui pindahan bank kepada **{b.bank_holder or b.name}**\n"
            f"{b.bank_name}, no. akaun **{b.bank_account}**\nNyatakan no. invois **{no}** sebagai "
            "rujukan.",
        )
        d.add(M.Note(pay, c.L("Payment details", "Maklumat bayaran")))
    else:
        d.add(M.Note(c.L("[[Bank details: add them to the company kit]]",
                         "[[Maklumat bank: isi dalam kit syarikat]]"),
                     c.L("Payment details", "Maklumat bayaran")))  # fmt: skip
    if c.s("notes"):
        d.add(M.Para(c.s("notes"), muted=True))
    d.add(M.Para(c.s("thanks") or c.L("Thank you for your business.",
                                      "Terima kasih atas urusan niaga anda."),
                 align="left", bold=True))  # fmt: skip
    return d


def build_po(c: Ctx) -> M.Doc:
    no = _no(c)
    d = _doc(c, "Purchase Order", "Pesanan Belian", no)
    meta = [(c.L("PO No.", "No. PO"), no), (c.L("Date", "Tarikh"), c.date("date", True))]
    if c.s("quotation_ref"):
        meta.append((c.L("Your quotation", "Sebut harga tuan"), c.s("quotation_ref")))
    if c.date("delivery_date"):
        meta.append((c.L("Deliver by", "Hantar sebelum"), c.date("delivery_date")))
    if c.s("terms"):
        meta.append((c.L("Terms", "Terma"), c.s("terms")))
    deliver = _party_lines(c, "deliver_to")
    d.add(M.Parties(c.L("Supplier", "Pembekal"), _party_lines(c, "supplier"), meta,
                    c.L("Deliver to", "Hantar ke") if deliver else "", deliver))  # fmt: skip
    m = compute(c)
    d.add(items_table(c, m))
    d.add(M.Para(f"**{c.L('Amount in words', 'Amaun dalam perkataan')}:** {words(c, m.total)}",
                 align="left", space=4))  # fmt: skip
    cond = c.items("conditions") or [
        c.L("Please quote our PO number on your delivery order and invoice.",
            "Sila nyatakan nombor PO kami pada pesanan penghantaran dan invois."),
        c.L("Goods are subject to inspection and acceptance on delivery.",
            "Barangan tertakluk kepada pemeriksaan dan penerimaan semasa penghantaran."),
    ]  # fmt: skip
    d.add(M.Heading(c.L("Conditions", "Syarat"), 3), M.Bullets(cond))
    d.add(
        M.Spacer(2),
        M.SignBoxes(
            [
                c.L("Prepared by", "Disediakan oleh"),
                c.L("Approved by", "Diluluskan oleh"),
                c.L("Accepted by supplier", "Diterima oleh pembekal"),
            ]
        ),
    )
    return d


def build_do(c: Ctx) -> M.Doc:
    no = _no(c)
    d = _doc(c, "Delivery Order", "Pesanan Penghantaran", no)
    meta = [(c.L("DO No.", "No. DO"), no), (c.L("Date", "Tarikh"), c.date("date", True))]
    for key, en, ms in (("po_ref", "Your PO No.", "No. PO Tuan"),
                        ("invoice_ref", "Invoice No.", "No. Invois"),
                        ("vehicle", "Vehicle", "Kenderaan")):  # fmt: skip
        if c.s(key):
            meta.append((c.L(en, ms), c.s(key)))
    deliver = _party_lines(c, "deliver_to")
    d.add(M.Parties(c.L("Customer", "Pelanggan"), _party_lines(c, "customer"), meta,
                    c.L("Deliver to", "Hantar ke") if deliver else "", deliver))  # fmt: skip
    d.add(items_table(c, compute(c), priced=False))
    if c.s("notes"):
        d.add(M.Note(c.s("notes"), c.L("Notes", "Catatan")))
    d.add(M.Para(c.L("Received the above goods in good order and condition.",
                     "Barangan di atas telah diterima dalam keadaan baik dan sempurna."),
                 align="left", bold=True))  # fmt: skip
    d.add(
        M.SignBoxes(
            [
                c.L("Issued by", "Dikeluarkan oleh"),
                c.L("Delivered by", "Dihantar oleh"),
                c.L("Received by", "Diterima oleh"),
            ],
            [c.L("Name", "Nama"), c.L("IC No.", "No. K/P"), c.L("Date", "Tarikh")],
        )
    )
    return d


_ITEMS = "[{description, qty, unit, unit_price}] (description may have a 2nd line)"
_CLIENT = "{name, org, address, attention, phone, email} or lines of text"

KINDS = [
    Kind(
        "quotation",
        "commerce",
        "Quotation",
        "Sebut harga",
        "Prices for a client, with totals, SST, amount in words, terms and acceptance.",
        "corporate",
        "quotation",
        "QT",
        (
            F("client", "party", True, _CLIENT),
            F("items", "items", True, _ITEMS),
            F("subject"),
            F("intro"),
            F("valid_until", "date"),
            F("validity_days", "number"),
            F("discount", "number"),
            F("tax_rate", "number", hint="% (default: company kit)"),
            F("terms", "list"),
            F("delivery"),
            F("notes"),
            F("their_ref"),
            F("prepared_by"),
            F("date", "date"),
            F("number", hint="default: next QT number"),
        ),
        build_quotation,
        sections="QUOTATION + no., client | details box, items, totals, "
        "words, terms, signature boxes",
        example={
            "client": {
                "name": "Encik Ahmad",
                "org": "Syarikat Contoh Sdn Bhd",
                "address": "No. 1, Jalan Contoh\n50000 Kuala Lumpur",
            },
            "subject": "Supply of office laptops",
            "validity_days": 30,
            "items": [
                {
                    "description": "Laptop 14-inch, i5, 16 GB",
                    "qty": 5,
                    "unit": "unit",
                    "unit_price": 3200,
                }
            ],
        },
    ),  # fmt: skip
    Kind(
        "invoice",
        "commerce",
        "Invoice",
        "Invois",
        "Bill a client, with bank details from the company kit.",
        "corporate",
        "invoice",
        "INV",
        (
            F("client", "party", True, _CLIENT),
            F("items", "items", True, _ITEMS),
            F("due_date", "date"),
            F("po_ref"),
            F("do_ref"),
            F("terms"),
            F("ship_to", "party"),
            F("discount", "number"),
            F("tax_rate", "number"),
            F("notes"),
            F("thanks"),
            F("date", "date"),
            F("number"),
        ),
        build_invoice,
    ),  # fmt: skip
    Kind(
        "purchase_order",
        "commerce",
        "Purchase order",
        "Pesanan belian",
        "Order goods or services from a supplier.",
        "corporate",
        "purchase",
        "PO",
        (
            F("supplier", "party", True, _CLIENT),
            F("items", "items", True, _ITEMS),
            F("deliver_to", "party"),
            F("delivery_date", "date"),
            F("quotation_ref"),
            F("terms"),
            F("conditions", "list"),
            F("discount", "number"),
            F("tax_rate", "number"),
            F("date", "date"),
            F("number"),
        ),
        build_po,
    ),  # fmt: skip
    Kind(
        "delivery_order",
        "commerce",
        "Delivery order",
        "Pesanan penghantaran",
        "Goods delivered to a customer (no prices), with received-by boxes.",
        "corporate",
        "delivery",
        "DO",
        (
            F("customer", "party", True, _CLIENT),
            F("items", "items", True, "[{description, qty, unit, remarks}]"),
            F("deliver_to", "party"),
            F("po_ref"),
            F("invoice_ref"),
            F("vehicle"),
            F("notes"),
            F("date", "date"),
            F("number"),
        ),
        build_do,
    ),  # fmt: skip
]
