#!/usr/bin/env python3
"""Snow v0 - wykresy z nagrania.

Użycie:
    python snow_plot.py run_001.bin          # jeden zjazd
    python snow_plot.py runs                 # wszystkie .bin z folderu
    python snow_plot.py run_001.bin --csv    # dodatkowo CSV z danymi
    python snow_plot.py run_001.bin --no-show   # tylko zapisz PNG

Potrzebne: pip install numpy matplotlib
"""
import argparse
import math
import os
import struct
import sys

import numpy as np
import matplotlib.pyplot as plt

HDR_FMT = "<4sBBH" + "f" * 11
G = 9.81
TOE = "#5BB8F5"     # palce - błękit (jak w projekcie apki)
HEEL = "#FF7F6B"    # pięty - koral
LIME = "#B5D93A"


def load(path):
    data = open(path, "rb").read()
    hs = struct.calcsize(HDR_FMT)
    h = struct.unpack_from(HDR_FMT, data, 0)
    if h[0] != b"SNOW":
        raise ValueError("%s: to nie jest plik Snow" % path)
    flags, odr = h[2], h[3]
    acc_s, gyr_s = h[4], h[5]
    up, nose, bias = np.array(h[6:9]), np.array(h[9:12]), np.array(h[12:15])
    body = data[hs:]
    n_end = dur_ms = None
    if len(body) >= 12 and body[-12:-8] == b"SEND":
        n_end, dur_ms = struct.unpack_from("<II", body, len(body) - 8)
        body = body[:-12]
    n = len(body) // 12
    raw = np.frombuffer(body[:n * 12], dtype="<i2").reshape(n, 6).astype(float)
    gi, ai = (3, 0) if flags & 1 else (0, 3)
    gyro = raw[:, gi:gi + 3] * gyr_s - bias           # °/s
    acc = raw[:, ai:ai + 3] * acc_s                    # g
    fs = float(odr)
    if n_end and dur_ms:
        real = n_end / (dur_ms / 1000.0)
        if abs(real / odr - 1) < 0.06:                  # zegar czujnika vs zegar ESP
            fs = real
    return dict(name=os.path.basename(path), fs=fs, gyro=gyro, acc=acc, up=up, nose=nose,
                sign=-1 if flags & 2 else 1, complete=n_end is not None)


def board_frame(up, nose):
    z = up / np.linalg.norm(up)
    x = nose - np.dot(nose, z) * z
    x /= np.linalg.norm(x)
    y = np.cross(z, x)
    return x, y, z


def track_up(gyro, acc, fs):
    """Ten sam filtr co w urządzeniu: wektor pionu obracany żyroskopem,
    poprawiany akcelerometrem tylko gdy |a| ~ 1 g."""
    dt = 1.0 / fs
    ka, kc, kb = dt / 0.05, dt / 1.5, dt / 20.0
    still_w = math.radians(3.0)
    w_all = np.radians(gyro).tolist()
    a_all = acc.tolist()
    n0 = max(1, int(0.3 * fs))
    u = acc[:n0].mean(axis=0)
    u = (u / np.linalg.norm(u)).tolist()
    ux, uy, uz = u
    alx, aly, alz = acc[0].tolist()
    bx = by = bz = 0.0
    out = np.empty((len(a_all), 3))
    for i in range(len(a_all)):
        wx, wy, wz = w_all[i]
        wx -= bx; wy -= by; wz -= bz
        nx = ux + (uy * wz - uz * wy) * dt
        ny = uy + (uz * wx - ux * wz) * dt
        uz = uz + (ux * wy - uy * wx) * dt
        ux, uy = nx, ny
        ax, ay, az = a_all[i]
        alx += (ax - alx) * ka; aly += (ay - aly) * ka; alz += (az - alz) * ka
        an = math.sqrt(alx * alx + aly * aly + alz * alz)
        wn = math.sqrt(wx * wx + wy * wy + wz * wz)
        if 0.92 < an < 1.08:
            ux += (alx / an - ux) * kc; uy += (aly / an - uy) * kc; uz += (alz / an - uz) * kc
            if wn < still_w:          # postój: dopasuj resztkowy dryf żyroskopu
                bx += wx * kb
                by += wy * kb
                bz += wz * kb
        nn = math.sqrt(ux * ux + uy * uy + uz * uz)
        ux /= nn; uy /= nn; uz /= nn
        out[i] = (ux, uy, uz)
    return out


def smooth(x, n):
    """Średnia krocząca z n próbek (brzegi bez zawyżania/zaniżania)."""
    if n <= 1:
        return x
    k = np.ones(n) / n
    p = np.pad(x, (n // 2, n - 1 - n // 2), mode="edge")
    return np.convolve(p, k, mode="valid")


def runs_of(mask):
    """Zwraca listę (start, koniec) ciągów True."""
    d = np.diff(np.concatenate(([0], mask.astype(int), [0])))
    return list(zip(np.where(d == 1)[0], np.where(d == -1)[0]))


def analyse(r):
    fs = r["fs"]
    acc, gyro = r["acc"], r["gyro"]
    n = len(acc)
    t = np.arange(n) / fs
    _, yb, zb = board_frame(r["up"], r["nose"])
    u = track_up(gyro, acc, fs)
    edge = np.degrees(np.arctan2(u @ yb, u @ zb)) * r["sign"]
    edge_s = smooth(edge, max(1, int(0.1 * fs)))
    an = np.linalg.norm(acc, axis=1)
    hp = an - smooth(an, max(1, int(0.25 * fs)))
    vib = np.sqrt(smooth(hp * hp, max(1, int(0.5 * fs))))
    # skoki: w locie czujnik "nie czuje" grawitacji -> |a| blisko 0.
    # Lot = |a| < 0,4 g, dziury krótsze niż 0,08 s sklejane, min. 0,15 s.
    segs = []
    for a, b in runs_of(smooth(an, 5) < 0.4):
        if segs and (a - segs[-1][1]) / fs < 0.08:
            segs[-1] = (segs[-1][0], b)
        else:
            segs.append((a, b))
    jumps = []
    for a, b in segs:
        ta = (b - a) / fs
        if ta >= 0.15:
            jumps.append((t[a], t[min(b, n - 1)], ta, G * ta * ta / 8))
    # zakręty: zmiana krawędzi z histerezą ±8°
    turns, state = 0, 0
    for e in edge_s[:: max(1, int(fs / 20))]:
        s = 1 if e > 8 else (-1 if e < -8 else state)
        if s != state and state != 0:
            turns += 1
        state = s
    return dict(t=t, edge=edge_s, an=an, vib=vib, jumps=jumps, turns=turns,
                maxT=max(0.0, edge_s.max()), maxH=max(0.0, -edge_s.min()))


def plot(r, a, png, show):
    t = a["t"]
    fig, ax = plt.subplots(3, 1, sharex=True, figsize=(13, 8.5),
                           gridspec_kw=dict(height_ratios=[2, 1.3, 1]))
    e = a["edge"]
    ax[0].plot(t, e, color="#222", lw=0.8)
    ax[0].fill_between(t, 0, e, where=e > 0, color=TOE, alpha=0.6, label="palce (toe)")
    ax[0].fill_between(t, 0, e, where=e < 0, color=HEEL, alpha=0.6, label="pięty (heel)")
    ax[0].axhline(0, color="#888", lw=0.6)
    ax[0].set_ylabel("kąt krawędzi [°]")
    ax[0].legend(loc="upper right")
    ax[0].grid(alpha=0.3)
    ax[1].plot(t, a["an"], color="#333", lw=0.6)
    ax[1].axhline(1, color="#888", lw=0.6, ls="--")
    for j, (t0, t1, ta, h) in enumerate(a["jumps"]):
        ax[1].axvspan(t0, t1, color=LIME, alpha=0.8, label="lot" if j == 0 else None)
        ax[1].annotate("%.2f s\n~%.0f cm" % (ta, h * 100), (t1, 0.1), fontsize=8)
    ax[1].set_ylabel("|a| [g]")
    if a["jumps"]:
        ax[1].legend(loc="upper right")
    ax[1].grid(alpha=0.3)
    ax[2].plot(t, a["vib"], color="#7a5cff", lw=0.8)
    ax[2].set_ylabel("wibracje RMS [g]")
    ax[2].set_xlabel("czas [s]")
    ax[2].grid(alpha=0.3)
    fig.suptitle("%s  |  %.0f s  |  max palce %.0f°, pięty %.0f°  |  zakręty %d  |  skoki %d"
                 % (r["name"], t[-1], a["maxT"], a["maxH"], a["turns"], len(a["jumps"])))
    fig.tight_layout()
    fig.savefig(png, dpi=110)
    if show:
        plt.show()
    plt.close(fig)


def main():
    p = argparse.ArgumentParser(description="Wykresy z nagrań Snow")
    p.add_argument("path", help="plik run_XXX.bin albo folder z nimi")
    p.add_argument("--csv", action="store_true", help="zapisz też CSV")
    p.add_argument("--no-show", action="store_true", help="nie otwieraj okna, tylko PNG")
    args = p.parse_args()
    if os.path.isdir(args.path):
        files = sorted(os.path.join(args.path, f) for f in os.listdir(args.path) if f.endswith(".bin"))
    else:
        files = [args.path]
    if not files:
        sys.exit("Brak plików .bin")
    for path in files:
        r = load(path)
        a = analyse(r)
        print("\n== %s ==" % r["name"])
        print("czas %.1f s, %d próbek, %.1f Hz%s" % (a["t"][-1], len(a["t"]), r["fs"],
              "" if r["complete"] else "  (nagranie urwane - brak końcówki pliku)"))
        print("max kąt: palce %.0f°, pięty %.0f°   zakręty: %d" % (a["maxT"], a["maxH"], a["turns"]))
        for t0, t1, ta, h in a["jumps"]:
            print("skok @ %.1f s: lot %.2f s -> ok. %.0f cm (liczone jak na płaskim)" % (t0, ta, h * 100))
        png = os.path.splitext(path)[0] + ".png"
        plot(r, a, png, show=not args.no_show and len(files) == 1)
        print("wykres:", png)
        if args.csv:
            csvp = os.path.splitext(path)[0] + ".csv"
            m = np.column_stack([a["t"], r["gyro"], r["acc"], a["edge"], a["an"], a["vib"]])
            np.savetxt(csvp, m, delimiter=",", fmt="%.4f",
                       header="t_s,gx_dps,gy_dps,gz_dps,ax_g,ay_g,az_g,krawedz_deg,a_g,wibracje_g",
                       comments="")
            print("csv:", csvp)


if __name__ == "__main__":
    main()
