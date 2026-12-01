"""RESEARCH PROBE 5: where the navigation time goes, and two possible speed-ups.

A. TRANSFER TUNING. One persistent connection (so connect time is excluded), three SDK transfer
   settings, three FAST uploads each. Reports transfer vs refresh from the SDK's own log lines.
B. BUTTONS OVER A HELD CONNECTION. While connected the display stops advertising, so
   advertisement button detection goes deaf. The SDK can read the same 16-byte record over
   GATT (read_msd). This polls it and prints the dynamic button byte, so you can press keys
   and see whether a persistent connection could still hear them.

REFRESHES THE PANEL about 9 times in phase A. Stop live_worker.py first (one connection only).

  py -3.13 tools/opendisplay_probe/probe_speed.py            # A then B
  py -3.13 tools/opendisplay_probe/probe_speed.py --only b   # buttons phase only (no refresh)
"""

from __future__ import annotations

import argparse
import asyncio
import time

from bleak.backends.device import BLEDevice
from opendisplay import OpenDisplayDevice, RefreshMode, prepare_image

from card import make_card
from common import Recorder, SdkEvents, add_target_args, mask, resolve_target, retry, stats


async def open_device(address, config, **kw):
    async def attempt(i):
        dev = OpenDisplayDevice(address, ble_device=BLEDevice(address, "direct", None), config=config,
                                timeout=10.0, max_attempts=1, **kw)
        await dev.__aenter__()
        return dev
    return await retry(attempt, attempts=5, backoff=(1.0, 2.0, 4.0))


async def phase_a(address, config, rec, ev):
    settings = [("default (ack 8, window 16)", {}),
                ("wide (ack 32, window 32)", {"blocks_per_ack": 32, "max_queue_size": 32}),
                ("legacy stop-and-wait", {"max_queue_size": 1})]
    for name, kw in settings:
        dev = await open_device(address, config, **kw)
        tr, rf = [], []
        for i in range(3):
            img = make_card(i + 1, 3, label="speed")
            prepared = await asyncio.to_thread(prepare_image, img, config=config)
            t0 = time.perf_counter()
            await dev.upload_prepared_image(prepared, refresh_mode=RefreshMode.FAST)
            t_rs = ev.first("Display refresh started", t0)
            t_rd = ev.first("Display refresh complete", t0)
            if t_rs and t_rd:
                tr.append(t_rs - t0)
                rf.append(t_rd - t_rs)
            await asyncio.sleep(2)
        await dev.__aexit__(None, None, None)
        print(f"{name:28s} transfer {stats(tr)}\n{'':28s} refresh  {stats(rf)}")
        rec.write(event="speed", setting=name, transfer=tr, refresh=rf)
        await asyncio.sleep(3)


async def phase_b(address, config, rec, seconds=40):
    dev = await open_device(address, config)
    print(f"\nconnected. Polling the button byte over GATT for {seconds}s.")
    print("Press KEY1, KEY2, KEY3 once each (any order) and note which you pressed.\n")
    last, rtts = None, []
    t_end = time.monotonic() + seconds
    while time.monotonic() < t_end:
        t = time.perf_counter()
        adv = await asyncio.wait_for(dev.read_msd(), 5)
        rtts.append(time.perf_counter() - t)
        b = adv.dynamic_data[0] if adv.dynamic_data else None
        if b != last:
            print(f"  byte0=0x{b:02x}  id={b & 7} count={(b >> 3) & 15} down={bool(b & 0x80)}   (read took {rtts[-1] * 1000:.0f} ms)")
            rec.write(event="msd_change", byte=b)
            last = b
        await asyncio.sleep(0.2)
    await dev.__aexit__(None, None, None)
    print("\nread_msd round trip:", stats(rtts))


async def main():
    ap = argparse.ArgumentParser()
    add_target_args(ap)
    ap.add_argument("--only", choices=("a", "b"))
    args = ap.parse_args()
    address = await resolve_target(args.address, args.name)
    rec = Recorder("speed")
    ev = SdkEvents()
    print(f"target {mask(address)}  log={rec.path}")
    dev = await open_device(address, None)
    config = dev.config
    await dev.__aexit__(None, None, None)
    if args.only != "b":
        await phase_a(address, config, rec, ev)
    if args.only != "a":
        await phase_b(address, config, rec)


if __name__ == "__main__":
    asyncio.run(main())
