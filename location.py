"""
Midnight Commits - Location and local time
Matches a GitHub profile's free-text location ("Osaka, Japan", "Seattle, WA")
to a city or country using geonamescache's offline data, then works out the
local time and day/night for an event there. No API calls.
"""

import re
import unicodedata
from collections import defaultdict
from datetime import datetime
from functools import cache
from zoneinfo import ZoneInfo

from astral import Observer
from astral.sun import elevation
from geonamescache import GeonamesCache

# Longest place name tried, in words ("Rio de Janeiro", "Bosnia and Herzegovina")
MAX_WORDS = 4
# Shorter Latin-script names are mostly codes, fragments and ordinary words
# ("Of" in Turkey, "Àt" for Ath in Belgium); short non-Latin ones ("東京") are
# real names, so they stay
MIN_NAME_LENGTH = 3
MIN_ALT_NAME_LENGTH = 4
# A country-only location gets a local time only if this share of the
# country's city population keeps the same clock (Germany, Brazil, Argentina
# yes; USA, Russia, Australia no)
DOMINANT_CLOCK_SHARE = 0.9
WORK_HOURS = range(9, 18)  # 09:00-17:59 local

# Common ways of writing a country that geonamescache doesn't list
COUNTRY_ALIASES = {
    "usa": "US", "us": "US", "united states of america": "US", "america": "US",
    "uk": "GB", "england": "GB", "scotland": "GB", "wales": "GB", "britain": "GB",
    "deutschland": "DE", "holland": "NL", "brasil": "BR", "espana": "ES",
    "turkiye": "TR", "korea": "KR", "czech republic": "CZ", "viet nam": "VN",
    "uae": "AE", "prc": "CN",
}

# Single words that are city names somewhere but almost never mean that city
# in a GitHub profile
NOT_CITIES = {
    "remote", "home", "earth", "world", "internet", "global", "online", "university",
    "area", "bay", "valley", "port", "north", "central", "forest", "from", "san",
    "union", "liberty", "independence", "paradise",
}


def normalize(text):
    """Lowercase, strip accents, keep letters only: "São Paulo/SP" -> "sao paulo sp"."""
    text = unicodedata.normalize("NFKD", text.lower())
    text = "".join(ch for ch in text if not unicodedata.combining(ch))
    return " ".join(re.findall(r"[^\W\d_]+", text))


def phrases(words):
    """Every run of 1..MAX_WORDS consecutive words."""
    for size in range(1, MAX_WORDS + 1):
        for start in range(len(words) - size + 1):
            yield " ".join(words[start:start + size])


@cache
def clock(timezone):
    """UTC offsets in January and July: timezones with equal clocks all year
    (America/Sao_Paulo and America/Bahia) give the same value."""
    zone = ZoneInfo(timezone)
    return tuple(datetime(2026, month, 1, tzinfo=zone).utcoffset() for month in (1, 7))


def build_indexes():
    """Built once at import: name -> cities, name -> country code, and each
    country's fallback point (or None when it spans several timezones)."""
    geonames = GeonamesCache()
    cities = list(geonames.get_cities().values())

    cities_by_name = defaultdict(list)
    for city in cities:
        main = normalize(city["name"])
        alternates = {normalize(alt) for alt in city.get("alternatenames", [])}
        for name in {main} | alternates:
            min_length = MIN_NAME_LENGTH if name == main else MIN_ALT_NAME_LENGTH
            if name and name not in NOT_CITIES and (len(name) >= min_length or not name.isascii()):
                cities_by_name[name].append(city)

    country_by_name = {}
    for code, country in geonames.get_countries().items():
        name = normalize(country["name"])
        country_by_name[name] = code
        country_by_name[name.removeprefix("the ")] = code  # "The Netherlands"
    country_by_name.update(COUNTRY_ALIASES)
    # US states only hint at the country: "Boise, ID" won't match, "Raleigh, North Carolina" will
    state_names = {normalize(s["name"]) for s in geonames.get_us_states().values()}

    # Fallback point for a country-only location: its biggest city on the
    # dominant clock, if DOMINANT_CLOCK_SHARE of its city population shares it
    population = defaultdict(lambda: defaultdict(int))
    for city in cities:
        population[city["countrycode"]][clock(city["timezone"])] += city["population"]
    country_points = {}
    for code, by_clock in population.items():
        main_clock, people = max(by_clock.items(), key=lambda item: item[1])
        if people >= DOMINANT_CLOCK_SHARE * sum(by_clock.values()):
            country_points[code] = max(
                (c for c in cities if c["countrycode"] == code and clock(c["timezone"]) == main_clock),
                key=lambda c: c["population"],
            )
    return cities_by_name, country_by_name, state_names, country_points


CITIES_BY_NAME, COUNTRY_BY_NAME, US_STATE_NAMES, COUNTRY_POINTS = build_indexes()

NO_LOCATION = {
    "city": None,
    "country_code": None,
    "latitude": None,
    "longitude": None,
    "timezone": None,
    "location_confidence": "none",
}


def place(city, confidence):
    return {
        "city": city["name"] if confidence == "city" else None,
        "country_code": city["countrycode"],
        "latitude": city["latitude"],
        "longitude": city["longitude"],
        "timezone": city["timezone"],
        "location_confidence": confidence,
    }


def match_location(text):
    """Match free text to a place. Returns the location columns of an event.

    - Every 1-4 word phrase is looked up as a city name (main or alternate)
      and as a country name. A phrase that names a country is never read as
      a city ("Mexico" is the country, "Mexico City" the city).
    - A named country (or US state) keeps only cities in that country;
      a trailing US state code ("Santa Clara, CA") keeps cities in that state.
    - Among the remaining cities the most populous wins ("London" -> UK,
      "London, Canada" -> Ontario).
    - No city but a country: the country, with the biggest city on its
      dominant clock as the point, or country_code only if it has several.
    """
    if not text:
        return dict(NO_LOCATION)

    countries = []  # in text order; the last one named wins a fallback
    candidates = []
    hinted = set()
    for phrase in phrases(normalize(text).split()):
        if phrase in COUNTRY_BY_NAME:
            countries.append(COUNTRY_BY_NAME[phrase])
            hinted.add(COUNTRY_BY_NAME[phrase])
        else:
            candidates += CITIES_BY_NAME.get(phrase, [])
        if phrase in US_STATE_NAMES:
            hinted.add("US")

    # "Santa Clara, CA": a trailing 2-letter code that is the state of a
    # matched US city picks that city. Other codes ("Berlin, DE") are ignored.
    state_code = re.search(r",\s*([A-Za-z]{2})\s*$", text)
    if state_code:
        in_state = [
            city for city in candidates
            if city["countrycode"] == "US" and city["admin1code"] == state_code.group(1).upper()
        ]
        candidates = in_state or candidates

    if hinted:
        candidates = [city for city in candidates if city["countrycode"] in hinted]
    if candidates:
        return place(max(candidates, key=lambda city: city["population"]), "city")

    if countries:
        country = countries[-1]
    elif hinted:
        country = "US"  # only a US state was named
    else:
        return dict(NO_LOCATION)
    if country in COUNTRY_POINTS:
        return place(COUNTRY_POINTS[country], "country")
    return {**NO_LOCATION, "country_code": country, "location_confidence": "country"}


def local_time_features(event_time, location):
    """Local hour, weekday and day/night of an event at a matched location.
    All None when the location has no timezone."""
    if location["timezone"] is None:
        return {
            "local_hour": None,
            "local_weekday": None,
            "is_weekend": None,
            "is_after_hours": None,
            "day_night": None,
        }
    local = event_time.astimezone(ZoneInfo(location["timezone"]))
    # The sun's height at that moment and place: above the horizon is day.
    # Unlike comparing with sunrise/sunset, this needs no "which day?" logic
    # and works where the sun doesn't set (polar summer).
    observer = Observer(location["latitude"], location["longitude"])
    sun_up = elevation(observer, event_time) > 0
    return {
        "local_hour": local.hour,
        "local_weekday": local.isoweekday(),  # 1 = Monday ... 7 = Sunday
        "is_weekend": local.isoweekday() >= 6,
        "is_after_hours": local.hour not in WORK_HOURS,
        "day_night": "DAY" if sun_up else "NIGHT",
    }
