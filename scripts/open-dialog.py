"""Choose a test fixture in Clefbound's own Windows file-open dialog.

Restrict all button and text messages to the #32770 of the exact child PID.
No global keyboard, desktop coordinates, clipboard or other app is accessed.
"""
import ctypes as C
from ctypes import wintypes as W
from pathlib import Path
import sys,time

u=C.windll.user32
pid=int(sys.argv[1])
file=Path(sys.argv[2]).resolve(strict=True)
if file.suffix.lower() not in ('.mid','.midi','.vst3'):
    raise ValueError('MIDI or VST3 fixture required')
dialog_label='VST3' if file.suffix.lower()=='.vst3' else 'MIDI'
u.SendMessageW.argtypes=[W.HWND,W.UINT,W.WPARAM,W.LPARAM]
u.SendMessageW.restype=C.c_ssize_t
u.GetDlgItem.argtypes=[W.HWND,C.c_int]
u.GetDlgItem.restype=W.HWND
def kind(hwnd):
    s=C.create_unicode_buffer(256)
    u.GetClassNameW(hwnd,s,256)
    return s.value
def title(hwnd):
    text=C.create_unicode_buffer(180)
    u.GetWindowTextW(hwnd,text,180)
    return text.value
def owned(hwnd):
    owner=W.DWORD()
    u.GetWindowThreadProcessId(hwnd,C.byref(owner))
    return owner.value==pid
dialogs=[]
edits=[]
observed=set()
@C.WINFUNCTYPE(W.BOOL,W.HWND,W.LPARAM)
def check(hwnd,_):
    if owned(hwnd) and (u.IsWindowVisible(hwnd) or kind(hwnd)=='#32770'):
        observed.add((kind(hwnd),title(hwnd),bool(u.IsWindowVisible(hwnd))))
    if owned(hwnd) and kind(hwnd)=='#32770' and u.IsWindowVisible(hwnd):
        if dialog_label in title(hwnd):dialogs.append(hwnd)
    return 1
@C.WINFUNCTYPE(W.BOOL,W.HWND,W.LPARAM)
def controls(hwnd,_):
    if owned(hwnd) and kind(hwnd)=='Edit' and u.IsWindowVisible(hwnd) and u.IsWindowEnabled(hwnd):
        edits.append(hwnd)
    return 1
for i in range(90):
    if not dialogs:u.EnumWindows(check,0)
    if dialogs:
        u.EnumChildWindows(dialogs[0],controls,0)
        if edits:break
    time.sleep(.075)
if not dialogs:sys.exit('No open dialog. Own windows '+repr(observed))
if len(edits)!=1:
    edits=[e for e in edits if u.GetDlgCtrlID(e) in (1001,1152)]
if len(edits)!=1:sys.exit('File name field not unambiguous')
dialog=dialogs[0]
target=edits[0]
text=C.create_unicode_buffer(str(file))
if not u.SendMessageW(target,12,0,C.addressof(text)):sys.exit('Set filename failed')
time.sleep(.12)
button=u.GetDlgItem(dialog,1)
if not button or not owned(button) or kind(button)!='Button':sys.exit('File open button not found')
u.PostMessageW(button,0xF5,0,0)
for i in range(100):
    if not u.IsWindow(dialog) or not u.IsWindowVisible(dialog):break
    time.sleep(.05)
else:sys.exit('File open dialog still visible')
print("Windows File Open OK",file.name)
