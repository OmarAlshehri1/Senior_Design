"""The AI-unscored reason explains a missing score; it never changes one."""
from app.services.payments_primary_model import PaymentsPrimaryModel
from app.services.primary_dataset import unscored_reason


class _Payments(PaymentsPrimaryModel):
    def __init__(self):  # no artifact is loaded for these checks
        pass


def test_reason_is_absent_when_the_model_scored():
    assert unscored_reason(_Payments(), {"currency": "SAR"}, 12.5) is None
    assert unscored_reason(object(), {}, 0) is None


def test_payments_model_reasons_follow_its_eligibility_rules():
    model = _Payments()
    base = {"currency": "USD", "amount": 250.0, "timestamp": "2026-12-01T10:00:00Z"}
    # The live demo transactions were entered in SAR; the Payments model scores USD only.
    assert unscored_reason(model, {**base, "currency": "SAR"}, None) == "MODEL_CURRENCY_NOT_SUPPORTED"
    assert unscored_reason(model, {**base, "amount": 0}, None) == "AMOUNT_NOT_SCOREABLE"
    assert unscored_reason(model, {**base, "amount": None}, None) == "AMOUNT_NOT_SCOREABLE"
    assert unscored_reason(model, {**base, "timestamp": None}, None) == "TIMESTAMP_REQUIRED"
    assert unscored_reason(model, base, None) == "AI_SCORE_UNAVAILABLE"


def test_other_models_report_a_generic_reason():
    assert unscored_reason(object(), {"currency": "SAR"}, None) == "AI_SCORE_UNAVAILABLE"
