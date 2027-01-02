"""
Loads MaxMind's GeoLite2 CSV archives into the crawler's range tables. Run by refresh-geoip.sh:

    geoip-load.py <city.zip> <asn.zip> <psql command...>

The database also serves the site, so six million rows go in gently: fifty thousand at a time into
new tables, resting after each part and waiting while the disk is busy. The indexes are there from
the start, because built at the end each would be one long burst that nothing can slow down. The new
tables then take the live ones' place in one short transaction. Until that moment the old ranges stay
as they are, whatever fails.
"""

import csv
import io
import os
import re
import signal
import subprocess
import sys
import time
import zipfile

CHUNK_ROWS = 50_000
# Share of time, over ten seconds, in which something waited for the disk. Everyday use stays under 10.
BUSY_PERCENT = 20
PRESSURE_FILE = os.environ.get("GEOIP_PRESSURE_FILE", "/proc/pressure/io")
MAX_WAIT_SECONDS = int(os.environ.get("GEOIP_MAX_WAIT_SECONDS", 3_600))
# The least rest after fifty thousand rows, which are about 10 MB of writes.
REST_SECONDS = float(os.environ.get("GEOIP_REST_SECONDS", 2))
# Less than this share of the live rows is a cut-short archive, not a month's change.
MIN_SHARE_OF_LIVE = 0.8
SWAP_ATTEMPTS = 20
SWAP_RETRY_SECONDS = 5


class Stop(Exception):
    """Ends the run with the live tables untouched."""


class Psql:
    """One connection per step, so the archives' text only ever arrives as data, never as commands."""

    def __init__(self, command):
        self.command = [*command, "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-c"]

    def succeeds(self, sql):
        return subprocess.run([*self.command, sql], stdin=subprocess.DEVNULL).returncode == 0

    def must(self, sql):
        done = subprocess.run(
            [*self.command, sql], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, text=True
        )
        if done.returncode != 0:
            raise Stop("a step failed in the database")
        return done.stdout

    def copy(self, table, columns, rows, pace):
        """
        Creates the next version of a table and fills it. An empty field is NULL, as CSV reads it.
        FREEZE, allowed in the transaction that made the table, spares writing every page again when
        it is first read. Returns how many rows were sent.
        """
        steps = (
            "BEGIN",
            f"CREATE TABLE {table}_next (LIKE {table} INCLUDING DEFAULTS)",
            NEXT_INDEX[table],
            f"COPY {table}_next ({columns}) FROM STDIN WITH (FORMAT csv, FREEZE)",
            "COMMIT",
        )
        arguments = [a for step in steps for a in ("-c", step)]
        process = subprocess.Popen(
            [*self.command[:-1], *arguments], stdin=subprocess.PIPE, text=True, encoding="utf-8"
        )
        total = 0
        try:
            # Leaving the block closes the pipe, which is what ends the data.
            with process.stdin as pipe:
                writer = csv.writer(pipe, lineterminator="\n")
                began = time.monotonic()
                for row in rows:
                    writer.writerow(row)
                    total += 1
                    if total % CHUNK_ROWS == 0:
                        pipe.flush()
                        pace.after(time.monotonic() - began)
                        began = time.monotonic()
        except BrokenPipeError:
            pass  # psql ended early: its exit code says so below.
        finally:
            code = process.wait()
        if code != 0:
            raise Stop(f"{table}_next did not load")
        pace.after(0)
        return total


class Pace:
    """Rests after each step, and holds the next one back while the disk is busy."""

    def __init__(self):
        self.waited = 0

    def after(self, worked):
        time.sleep(max(worked, REST_SECONDS))
        while disk_pressure() > BUSY_PERCENT:
            if self.waited >= MAX_WAIT_SECONDS:
                raise Stop(f"the disk was busy for {self.waited} seconds in all")
            time.sleep(5)
            self.waited += 5


def disk_pressure():
    """Zero where the kernel does not report it: then the rests alone set the pace."""
    try:
        with open(PRESSURE_FILE) as f:
            return float(re.search(r"some avg10=([\d.]+)", f.read()).group(1))
    except (OSError, AttributeError):
        return 0.0


def rows_of(archive, *names):
    """The rows of the named files, read inside the archive, each as a dict by column name."""
    with zipfile.ZipFile(archive) as z:
        for name in names:
            inside = [n for n in z.namelist() if n.endswith(f"/{name}")]
            if len(inside) != 1:
                raise Stop(f"{name} is not in the archive")
            with z.open(inside[0]) as raw:
                for row in csv.DictReader(io.TextIOWrapper(raw, encoding="utf-8", newline="")):
                    # A missing field reads as None and an extra one sits under None.
                    if None in row or None in row.values():
                        raise Stop(f"{name} has a row with the wrong number of fields")
                    yield row


TABLES = ("net_geo_block", "net_geo_location", "net_asn_block")
# The indexes of schema-net.sql, under a name that is free until the swap.
NEXT_INDEX = {
    "net_geo_block": "CREATE INDEX net_geo_block_next_gist ON net_geo_block_next USING gist (network inet_ops)",
    "net_geo_location": "ALTER TABLE net_geo_location_next ADD CONSTRAINT net_geo_location_next_pkey PRIMARY KEY (geoname_id)",
    "net_asn_block": "CREATE INDEX net_asn_block_next_gist ON net_asn_block_next USING gist (network inet_ops)",
}
# Each new index, and the name the schema knows it by.
INDEXES = {
    "net_geo_block_next_gist": "net_geo_block_gist",
    "net_geo_location_next_pkey": "net_geo_location_pkey",
    "net_asn_block_next_gist": "net_asn_block_gist",
}
DROP_NEXT = "SET client_min_messages = warning; DROP TABLE IF EXISTS " + ", ".join(
    f"{t}_next" for t in TABLES
)


def fill(db, pace, city_zip, asn_zip):
    blocks = rows_of(city_zip, "GeoLite2-City-Blocks-IPv4.csv", "GeoLite2-City-Blocks-IPv6.csv")
    places = rows_of(city_zip, "GeoLite2-City-Locations-en.csv")
    networks = rows_of(asn_zip, "GeoLite2-ASN-Blocks-IPv4.csv", "GeoLite2-ASN-Blocks-IPv6.csv")
    return {
        "net_geo_block": db.copy(
            "net_geo_block", "network, geoname_id, lat, lon",
            ((r["network"], r["geoname_id"], r["latitude"], r["longitude"]) for r in blocks), pace,
        ),
        "net_geo_location": db.copy(
            "net_geo_location", "geoname_id, country, city",
            ((r["geoname_id"], r["country_name"], r["city_name"]) for r in places if r["geoname_id"]),
            pace,
        ),
        "net_asn_block": db.copy(
            "net_asn_block", "network, asn, asn_org",
            (
                (r["network"], r["autonomous_system_number"], r["autonomous_system_organization"])
                for r in networks
            ),
            pace,
        ),
    }


def check_whole(db, loaded):
    for table, count in loaded.items():
        live = int(db.must(f"SELECT count(*) FROM {table}"))
        if count == 0 or count < live * MIN_SHARE_OF_LIVE:
            raise Stop(f"{table}: {count} rows in the archive against {live} live, so it is not whole")


def check_owner(db):
    """A table belongs to whoever makes it, and the crawler must keep its access after the swap."""
    names = ", ".join(f"'{t}'::regclass" for t in TABLES)
    if db.must(
        f"SELECT bool_and(pg_get_userbyid(relowner) = current_user) FROM pg_class WHERE oid IN ({names})"
    ).strip() != "t":
        raise Stop("this role does not own the live tables")


def swap(db, pace, loaded):
    """
    Waits a few seconds at most for the crawler, and tries again rather than make it queue. The rows
    are counted once more under the lock, so what goes live is what was sent. `net_node` is locked
    before the ranges, the order in which the crawler takes them. Clearing the stamp is what places
    every known node again, against the new ranges, on its next cycle.
    """
    whole = " AND ".join(f"(SELECT count(*) FROM {t}_next) = {n}" for t, n in loaded.items())
    transaction = "; ".join((
        "BEGIN",
        "SET LOCAL lock_timeout = '3s'",
        f"LOCK TABLE {', '.join(f'{t}_next' for t in TABLES)} IN ACCESS EXCLUSIVE MODE",
        f"DO $$ BEGIN IF NOT ({whole}) THEN"
        " RAISE EXCEPTION 'the new tables do not hold what was sent'; END IF; END $$",
        "LOCK TABLE net_node IN ROW EXCLUSIVE MODE",
        f"DROP TABLE {', '.join(TABLES)}",
        *(f"ALTER TABLE {t}_next RENAME TO {t}" for t in TABLES),
        *(f"ALTER INDEX {new} RENAME TO {name}" for new, name in INDEXES.items()),
        "UPDATE net_node SET geo_checked_at = NULL",
        "COMMIT",
    ))
    for _ in range(SWAP_ATTEMPTS):
        # The server finishes a transaction it was sent, so ending here could misreport the outcome.
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        if db.succeeds(transaction):
            return
        signal.signal(signal.SIGTERM, stopped)
        pace.after(SWAP_RETRY_SECONDS)
    raise Stop("the new tables could not take the place of the old ones")


def stopped(*_):
    raise Stop("the run was ended from outside")


def main():
    city_zip, asn_zip, *command = sys.argv[1:]
    db, pace = Psql(command), Pace()
    signal.signal(signal.SIGTERM, stopped)
    try:
        check_owner(db)
        db.must(DROP_NEXT)
        loaded = fill(db, pace, city_zip, asn_zip)
        check_whole(db, loaded)
        for table in TABLES:
            db.must(f"ANALYZE {table}_next")
        swap(db, pace, loaded)
    except Stop as stop:
        sys.exit(f"GeoIP tables not refreshed, the old ones stay: {stop}")
    finally:
        # Nothing is left to drop after a swap.
        db.succeeds(DROP_NEXT)
    print(", ".join(f"{table} {count}" for table, count in loaded.items()))


main()
