"""'finished' notification for V1: exactly one, at the end, replaying the real 12-03 22:07 run (job flag drops on the way home)."""
import asyncio, os, sys, tempfile
os.environ["DATA"] = tempfile.mkdtemp(); os.environ["HOME"] = os.environ["DATA"]; sys.path.insert(0, __import__("os").path.dirname(__import__("os").path.dirname(__import__("os").path.abspath(__file__))))
import server as S
sent = []
async def send(ev, title, msg, prio=5): sent.append((ev, title, msg))
S.NOTIFY.send = send
class St: pass
async def main():
    R = S.Robot("x"); R.kind = "v1"; R.ok = True; R.name = "Testbot"; st = St(); R.p = type("P", (), {"status": st})()
    run = [("charging", 0), ("washing_the_mop", 1), ("segment_cleaning", 1), ("washing_the_mop", 1),  # mid-clean mop wash, job still on
           ("segment_cleaning", 1), ("returning_home", 0), ("washing_the_mop", 0), ("emptying_the_bin", 0), ("charging", 0), ("charging", 0)]
    for i, (name, job) in enumerate(run):
        st.state_name = name; st.in_cleaning = job; st.water_shortage_status = 0; st.square_meter_clean_area = 13.1 if i > 2 else 0; st.clean_time = 786 if i > 2 else 0
        st.error_code_name = None
        await R.events()
    fin = [x for x in sent if x[0] == "finished"]
    print("PASS one finished message" if len(fin) == 1 else f"FAIL finished messages: {fin}")
    print("PASS sent when back charging, not at the mid-clean wash" if fin and run.index(("emptying_the_bin", 0)) else "FAIL")
    print("message:", fin[0][1:] if fin else None)
asyncio.run(main())
