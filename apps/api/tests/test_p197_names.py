"""P197: people's names in one format (core/names.py; Prima's copy: prima.person_name_format)."""

import pytest

from agentic.core.names import person_name
from agentic.models import User

CASES = [
    ("MOHD FITRI BIN MANSOR", "Mohd Fitri bin Mansor"),
    ("mohd fitri bin mansor", "Mohd Fitri bin Mansor"),
    ("Mohd Fitri Bin Mansor", "Mohd Fitri bin Mansor"),
    ("NUR FARHANA BINTI ACHAMAN", "Nur Farhana binti Achaman"),
    ("Mohammad Azrul bin MD.Ramli", "Mohammad Azrul bin Md.Ramli"),
    ("nurul 'iffah binti roslan", "Nurul 'Iffah binti Roslan"),
    ("Siti A'Isyah Binti Zamzuri", "Siti A'isyah binti Zamzuri"),
    ("DATO' SRI AHMAD", "Dato' Sri Ahmad"),
    ("RAJ A/L KUMAR", "Raj a/l Kumar"),
    ("Azizan B. Abdul Rahman", "Azizan b. Abdul Rahman"),
    ("Norisah Bt. Amrial", "Norisah bt. Amrial"),
    ("  nur   al-amin  ", "Nur Al-Amin"),
    ("TAN AH KOW", "Tan Ah Kow"),
    ("Group HOD (practice · ARENA SDN BHD)", "Group HOD (practice · ARENA SDN BHD)"),
    ("Siti Zulaikha Binti Mohd Hashim (Promaster)", "Siti Zulaikha binti Mohd Hashim (Promaster)"),
    ("NUR HASZANI BINTI RAMLEE (Dway)", "Nur Haszani binti Ramlee (Dway)"),
    ("", ""),
]


@pytest.mark.parametrize(("raw", "want"), CASES)
def test_person_name(raw: str, want: str) -> None:
    assert person_name(raw) == want
    assert person_name(want) == want  # formatting twice changes nothing


def test_user_name_is_formatted_on_every_save() -> None:
    u = User(name="MUHAMMAD AZRI BIN SAHAR", email="a@example.com")
    assert u.name == "Muhammad Azri bin Sahar"
    u.name = "riduanhashim"
    assert u.name == "Riduanhashim"
