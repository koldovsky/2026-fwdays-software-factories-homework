# The rules of the structure forbid imports, so a time is read by hand. Written as
# YYYY-MM-DDTHH:MMZ with fixed widths, two valid times compare correctly as text.
_SHAPE = "0000-00-00T00:00Z"
_DAYS = (31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31)


# The time itself when it exists in the calendar, or None.
def _to_time(value):
    if not isinstance(value, str) or len(value) != len(_SHAPE):
        return None
    if not all(found in "0123456789" if wanted == "0" else found == wanted
               for found, wanted in zip(value, _SHAPE)):
        return None
    year, month, day = int(value[0:4]), int(value[5:7]), int(value[8:10])
    hour, minute = int(value[11:13]), int(value[14:16])
    if not 1 <= month <= 12 or hour > 23 or minute > 59:
        return None
    leap = year % 4 == 0 and (year % 100 != 0 or year % 400 == 0)
    days = 29 if month == 2 and leap else _DAYS[month - 1]
    return value if 1 <= day <= days else None


def _is_name(value):
    return isinstance(value, str) and len(value) > 0


# The room and the interval of a well-formed record, or None.
def _to_booking(record):
    if not isinstance(record, dict):
        return None
    room = record.get("roomId")
    start = _to_time(record.get("start"))
    end = _to_time(record.get("end"))
    if not _is_name(room) or start is None or end is None:
        return None
    return {"id": record.get("id"), "roomId": room, "start": start, "end": end}


# Whether the request starts or ends inside the booking. The end of the request is not
# included, so the last instant of it lies before `end`.
def _overlaps_edge(wanted, other):
    starts_inside = other["start"] <= wanted["start"] < other["end"]
    ends_inside = other["start"] < wanted["end"] <= other["end"]
    return starts_inside or ends_inside


def _answer(accepted, reason, conflict_ids=None):
    return {"accepted": accepted, "reason": reason, "conflictIds": conflict_ids or []}


# A missing or an extra argument is answered as the JavaScript version answers it.
def decideBooking(request=None, existing=None, *_):
    wanted = _to_booking(request)
    if wanted is None:
        return _answer(False, "INVALID_REQUEST")
    if wanted["end"] <= wanted["start"]:
        return _answer(False, "INVALID_INTERVAL")

    if not isinstance(existing, list):
        return _answer(False, "INVALID_EXISTING")
    bookings = [_to_booking(record) for record in existing]
    if not all(other is not None and _is_name(other["id"]) and other["end"] > other["start"]
               for other in bookings):
        return _answer(False, "INVALID_EXISTING")

    conflict_ids = [other["id"] for other in bookings
                    if other["roomId"] == wanted["roomId"] and _overlaps_edge(wanted, other)]
    return _answer(False, "OVERLAP", conflict_ids) if conflict_ids else _answer(True, None)
