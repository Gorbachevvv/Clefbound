"""Operate only the top-level window of the child process started by native.mjs."""
import ctypes as C
from ctypes import wintypes as W
import sys
import time

u=C.windll.user32
u.SetProcessDpiAwarenessContext(C.c_void_p(-4))
pid=int(sys.argv[1])
action=sys.argv[2]
items=[]
@C.WINFUNCTYPE(W.BOOL,W.HWND,W.LPARAM)
def check(handle,_):
    owner=W.DWORD()
    u.GetWindowThreadProcessId(handle,C.byref(owner))
    if owner.value==pid and u.IsWindowVisible(handle):
        rect=W.RECT()
        u.GetClientRect(handle,C.byref(rect))
        if (rect.right>100 and rect.bottom>100) or u.IsIconic(handle):items.append(handle)
    return 1
u.EnumWindows(check,0)
if not items:sys.exit(1)
w=items[0]
if action in ('maximize','restore','minimize'):
    u.ShowWindow(w,{'maximize':3,'restore':9,'minimize':6}[action])
if action=='bounds':
    r=W.RECT();u.GetWindowRect(w,C.byref(r))
    c=W.RECT();u.GetClientRect(w,C.byref(c))
    print(r.left,r.top,r.right,r.bottom,c.right,c.bottom,int(bool(u.IsZoomed(w))),int(bool(u.IsIconic(w))))
if action=='probe':
    name=C.create_unicode_buffer(256)
    for own in items:
        u.GetClassNameW(own,name,256)
        rect=W.RECT()
        u.GetClientRect(own,C.byref(rect))
        print(name.value,rect.right,rect.bottom)
if action=='close':
    u.PostMessageW(w,16,0,0)
if action=='size':
    sw,sh=map(int,sys.argv[3:5])
    u.ShowWindow(w,9)
    outer=W.RECT(); inner=W.RECT()
    u.GetWindowRect(w,C.byref(outer));u.GetClientRect(w,C.byref(inner))
    width=sw+outer.right-outer.left-inner.right
    height=sh+outer.bottom-outer.top-inner.bottom
    x=(u.GetSystemMetrics(0)-width)//2
    y=max(0,(u.GetSystemMetrics(1)-height)//2)
    u.SetWindowPos(w,0,x,y,width,height,0x0040)
    time.sleep(.15)
    u.GetClientRect(w,C.byref(inner))
    print(inner.right,inner.bottom,'DPI',u.GetDpiForWindow(w))
