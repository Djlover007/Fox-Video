// Nur fuer den Test: gibt die Software-Grafikkarte (WARP) als echte Karte aus.
#include <windows.h>
#include <dxgi1_6.h>
#include <cstdio>
typedef HRESULT (STDMETHODCALLTYPE *G1)(IDXGIAdapter1*, DXGI_ADAPTER_DESC1*); static G1 o1;
typedef HRESULT (STDMETHODCALLTYPE *G0)(IDXGIAdapter1*, DXGI_ADAPTER_DESC*); static G0 o0;
static HRESULT STDMETHODCALLTYPE h1(IDXGIAdapter1*a, DXGI_ADAPTER_DESC1*d){ HRESULT r=o1(a,d); if(SUCCEEDED(r)&&d->VendorId==0x1414){ d->VendorId=0x1002; d->DeviceId=0x73bf; d->Flags=0; } return r; }
static HRESULT STDMETHODCALLTYPE h0(IDXGIAdapter1*a, DXGI_ADAPTER_DESC*d){ HRESULT r=o0(a,d); if(SUCCEEDED(r)&&d->VendorId==0x1414){ d->VendorId=0x1002; d->DeviceId=0x73bf; } return r; }
static void patch(void**vt,int i,void*n,void**o){ DWORD p; if(vt[i]==n) return; *o=vt[i]; VirtualProtect(&vt[i],8,PAGE_READWRITE,&p); vt[i]=n; VirtualProtect(&vt[i],8,p,&p); }
extern "C" __declspec(dllexport) void* napi_register_module_v1(void*, void* ex){
  IDXGIFactory1*f=0; IDXGIAdapter1*a=0; HRESULT r=CreateDXGIFactory1(IID_PPV_ARGS(&f)); if(SUCCEEDED(r)) r=f->EnumAdapters1(0,&a);
  if(SUCCEEDED(r)){ void**vt=*(void***)a; patch(vt,8,(void*)h0,(void**)&o0); patch(vt,10,(void*)h1,(void**)&o1); DXGI_ADAPTER_DESC1 d; a->GetDesc1(&d); printf("hook ok %ls %x %x flags %x\n",d.Description,d.VendorId,d.DeviceId,d.Flags); } else printf("hook fehlt %lx\n",r);
  fflush(stdout); return ex; }
