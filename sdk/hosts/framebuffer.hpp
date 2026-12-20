#pragma once
#include <spectre/bridge.hpp>
#include "lvgl.h"
#include <algorithm>
#include <array>
#include <string_view>

namespace spectre::host {
constexpr int w=width,h=height;

// Sample memory-backed host, not a portable board/display driver. SDK users
// can put their own LVGL flush and touch callbacks around the same Panel.
struct Framebuffer {
  alignas(64) std::array<std::uint16_t,w*24> slab{};
  alignas(64) std::array<std::uint16_t,w*h> pixels{};
  lv_display_t* display=nullptr;
  lv_indev_t* input=nullptr;
  Panel panel;
  LineBridge bridge{panel};
  bool repaint=false,pressed=false;
  int x=0,y=0;
  static void flush(lv_display_t* d,const lv_area_t* a,uint8_t* bytes){
    auto& self=*static_cast<Framebuffer*>(lv_display_get_user_data(d));
    auto* p=reinterpret_cast<const uint16_t*>(bytes);
    for(int yy=a->y1;yy<=a->y2;yy++)
      for(int xx=a->x1;xx<=a->x2;xx++)self.pixels[yy*w+xx]=*p++;
    self.repaint=true;lv_display_flush_ready(d);
  }
  static void touch(lv_indev_t* dev,lv_indev_data_t* data){
    const auto& self=*static_cast<Framebuffer*>(lv_indev_get_user_data(dev));
    data->point.x=self.x;data->point.y=self.y;
    data->state=self.pressed?LV_INDEV_STATE_PRESSED:LV_INDEV_STATE_RELEASED;
  }
  Result boot(){
    if(display)return {Error::AlreadyAttached,"Framebuffer host already started"};
    display=lv_display_create(w,h);
    if(!display)return {Error::Allocation,"Could not create display"};
    lv_display_set_user_data(display,this);
    lv_display_set_color_format(display,LV_COLOR_FORMAT_RGB565);
    lv_display_set_buffers(display,slab.data(),nullptr,slab.size()*sizeof(std::uint16_t),LV_DISPLAY_RENDER_MODE_PARTIAL);
    lv_display_set_flush_cb(display,flush);
    input=lv_indev_create();
    if(!input){close();return {Error::Allocation,"Could not create touch input"};}
    lv_indev_set_type(input,LV_INDEV_TYPE_POINTER);
    lv_indev_set_display(input,display);
    lv_indev_set_user_data(input,this);
    lv_indev_set_read_cb(input,touch);
    auto result=panel.attach(lv_display_get_screen_active(display));
    if(!result)close();
    return result;
  }
  void close() noexcept{
    if(input){lv_indev_delete(input);input=nullptr;}
    panel.detach();
    if(display){lv_display_delete(display);display=nullptr;}
    bridge.cancel();
  }
  bool tick(std::uint32_t ms){
    if(ms)lv_tick_inc(ms);
    lv_timer_handler();const bool changed=repaint;repaint=false;return changed;
  }
  void point(int px,int py,bool down){
    if(!input)return;
    x=std::clamp(px,0,w-1);y=std::clamp(py,0,h-1);pressed=down;
    if(down)panel.pointer_active(true);
    lv_indev_read(input);
    if(!down)panel.pointer_active(false);
  }
  Result line(std::string_view value){
    if(value.substr(0,8)!="POINTER|")return bridge.line(value);
    value.remove_prefix(8);
    auto pop=[&](int& n,int min,int max){
      const auto d=value.find('|');
      const auto field=value.substr(0,d);
      if(d==std::string_view::npos||field.empty()||field.size()>12)return false;
      bool negative=field.front()=='-';auto digits=negative?field.substr(1):field;
      if(digits.empty())return false;
      int val=0;
      for(char c:digits){if(c<'0'||c>'9')return false;val=std::min(1000000,val*10+c-'0');}
      n=std::clamp(negative?-val:val,min,max);value.remove_prefix(d+1);return true;
    };
    int xx,yy;
    if(!pop(xx,0,w-1)||!pop(yy,0,h-1)||(value!="0"&&value!="1"))
      return {Error::InvalidFrame,"Invalid pointer record"};
    point(xx,yy,value=="1");return {};
  }
};
} // namespace spectre::host
