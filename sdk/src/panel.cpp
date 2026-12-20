#include <spectre/panel.hpp>
#include "lvgl.h"
#include <algorithm>
#include <cerrno>
#include <cmath>
#include <cstdlib>
#include <limits>
#include <map>
#include <new>
#include <string>
#include <utility>
#include <vector>

namespace spectre {
namespace {
using Row=std::vector<std::string>;
constexpr int W=width,H=height;
const lv_font_t* large_font() noexcept{
#if LV_FONT_MONTSERRAT_28
  return &lv_font_montserrat_28;
#else
  return LV_FONT_DEFAULT;
#endif
}
const lv_font_t* medium_font() noexcept{
#if LV_FONT_MONTSERRAT_18
  return &lv_font_montserrat_18;
#else
  return LV_FONT_DEFAULT;
#endif
}
bool ascii(std::string_view s){
  for(unsigned char c:s)if(c<32||c>126)return false;
  return true;
}
bool visible(std::string_view s){return s.find_first_not_of(' ')!=std::string_view::npos;}
bool identity(std::string_view id){
  if(id.empty()||id.size()>max_identity_bytes)return false;
  for(char c:id)if(!((c>='a'&&c<='z')||(c>='A'&&c<='Z')||(c>='0'&&c<='9')||c=='.'||c=='_'||c=='-'||c==':'))return false;
  return true;
}
bool integer(const std::string& s,unsigned max){
  if(s.empty()||s.size()>3)return false;
  unsigned n=0;
  for(char c:s){if(c<'0'||c>'9')return false;n=n*10+unsigned(c-'0');}
  return n<=max;
}
bool decimal(const std::string& s){
  if(s.empty()||s.size()>32)return false;
  for(char c:s)if(!(c>='0'&&c<='9')&&c!='.'&&c!='+'&&c!='-'&&c!='e'&&c!='E')return false;
  char* end=nullptr;
  // Validate without changing errno in the host.
  const int saved_errno=errno;
  errno=0;const double d=std::strtod(s.c_str(),&end);
  const bool okay=errno==0 && std::isfinite(d) && end==s.c_str()+s.size();
  errno=saved_errno;
  return okay;
}
Row split(std::string_view line){
  Row fields;size_t start=0;
  for(;;){
    const size_t delimiter=line.find('|',start);
    fields.emplace_back(line.substr(start,delimiter==std::string_view::npos?delimiter:delimiter-start));
    if(delimiter==std::string_view::npos)break;
    start=delimiter+1;
  }
  return fields;
}
struct CheckedFrame {
  std::string banner;
  std::vector<Row> rows;
  std::string control;
  bool final=false;
};
Result parse(FrameV1 frame, CheckedFrame& out){
  if(frame.version!=wire_version)return {Error::UnsupportedVersion,"Unsupported snapshot wire version"};
  if(frame.records.size()>max_frame_bytes)return {Error::Limit,"Snapshot exceeds 8192 bytes"};
  bool composed=false,ended=false,tree_started=false;
  unsigned num=0,levels=0,applies=0,nodes=0,leaves=0;
  int y=77;
  std::vector<std::string> groups;
  auto remain=frame.records;
  for(;!remain.empty();){
    const auto end=remain.find('\n');
    const auto line=remain.substr(0,end);
    remain=end==std::string_view::npos?std::string_view{}:remain.substr(end+1);
    ++num;
    auto fail=[num](const char* why, Error code=Error::InvalidFrame){return Result{code,why,num};};
    if(num>max_records)return fail("Too many records",Error::Limit);
    if(line.empty()||!ascii(line))return fail("Record must contain printable ASCII");
    if(line.size()>220)return fail("Record exceeds 220 bytes",Error::Limit);
    Row f=split(line);
    for(const auto& v:f)if(v.size()>max_identity_bytes)return fail("Field exceeds 64 bytes",Error::Limit);
    if(num==1){
      if(f.size()!=2||f[0]!="BEGIN")return fail("Expected BEGIN|title");
      out.banner=std::move(f[1]);continue;
    }
    if(f[0]=="END"){
      if(f.size()!=2||(f[1]!="0"&&f[1]!="1")||!remain.empty())return fail("Expected one terminal END|0 or END|1");
      out.final=f[1]=="1";ended=true;break;
    }
    if(f[0]=="COMPOSE"){
      if(num!=2||f.size()!=1)return fail("COMPOSE may only follow BEGIN");
      composed=true;out.rows.push_back(std::move(f));continue;
    }
    if(f[0]=="GROUP"||f[0]=="CLOSE"){
      if(!composed)return fail("Groups require COMPOSE");
      if(f[0]=="CLOSE"){
        if(f.size()!=1||groups.empty())return fail("Unmatched CLOSE");
        groups.pop_back();
      }else{
        if(f.size()!=5||(f[1]!="Stack"&&f[1]!="Card"&&f[1]!="Buttons"))return fail("Invalid group type");
        if((f[2]!="row"&&f[2]!="column")||!integer(f[3],24))return fail("Invalid group direction or gap");
        if(!f[4].empty()&&(f[1]!="Card"||(f[4]!="outline"&&f[4]!="ghost"&&f[4]!="default")))return fail("Invalid Card variant");
        if(groups.size()>=6||++nodes>30)return fail("Layout exceeds tree bounds",Error::Limit);
        if(groups.empty()&&(tree_started||f[1]!="Stack"))return fail("Expected exactly one root Stack");
        if(!groups.empty()&&groups.back()=="Buttons")return fail("Buttons cannot contain groups");
        groups.push_back(f[1]);tree_started=true;
      }
      out.rows.push_back(std::move(f));continue;
    }
    if(composed){
      if(groups.empty())return fail("Widget must be placed below root Stack");
      if(groups.size()>5||++nodes>30)return fail("Layout exceeds tree bounds",Error::Limit);
      if(groups.back()=="Buttons"&&f[0]!="APPLY"&&f[0]!="INERT")return fail("Buttons only accepts button records");
    }
    if(f.size()<2||!visible(f[1]))return fail("Missing widget label");
    if(f[0]=="READOUT"){
      if(f.size()!=4||!decimal(f[2]))return fail("READOUT needs a finite number and unit field");
      y+=57;
    }else if(f[0]=="HISTORY"){
      if(f.size()<3||f.size()>20)return fail("HISTORY needs 1–18 samples");
      for(size_t i=2;i<f.size();i++)if(!integer(f[i],100))return fail("HISTORY samples must be integers 0–100");
      y+=82;
    }else if(f[0]=="LEVEL"){
      if(f.size()!=4||!identity(f[1])||!visible(f[2])||!integer(f[3],100))return fail("LEVEL needs a stable ID, label and value 0–100");
      if(++levels>1)return fail("Only one Level per snapshot");
      out.control=f[1];y+=68;
    }else if(f[0]=="APPLY"){
      if(f.size()!=2||++applies>1)return fail("Only one Apply per snapshot");
      y+=41;
    }else if(f[0]=="TEXT"){
      if(!composed||f.size()!=3||!integer(f[2],2))return fail("TEXT needs Compose and a font index 0–2");
    }else if(f[0]=="INERT"){
      if(!composed||f.size()!=2)return fail("INERT requires Compose");
    }else return fail("Unknown widget record");
    if(!composed&&y>H)return fail("Panel height exceeds 360 pixels",Error::Limit);
    ++leaves;out.rows.push_back(std::move(f));
  }
  if(!ended)return {Error::InvalidFrame,"Missing END|0 or END|1",num};
  if(composed&&(!tree_started||!groups.empty()))return {Error::InvalidFrame,"Unclosed or missing root Stack",num};
  if(out.final&&(!leaves||!visible(out.banner)))return {Error::InvalidFrame,"Final frame needs a title and a visible widget",num};
  if(out.final&&applies>levels)return {Error::InvalidFrame,"Apply requires a Level",num};
  return {};
}
// A tiny three-row semantic layout. No scaling, clipping, nesting or scrolling.
constexpr int mono_margin=3;
struct MonoText {
  std::string heading,status,value;
};
bool fits_mono_text(const std::string& line,const lv_font_t* font,int max_height){
  lv_point_t size{};
  lv_text_get_size(&size,line.c_str(),font,0,0,mono_width-2*mono_margin,LV_TEXT_FLAG_EXPAND);
  return visible(line)&&size.x<=mono_width-2*mono_margin&&size.y<=max_height;
}
Result mono_text(const CheckedFrame& f,MonoText& t){
  if(!f.final)return {Error::NotFinal,"128x64 requires a final read-only frame"};
  if(!f.control.empty())return {Error::NotReadOnly,"128x64 does not support controls"};
  const auto& rows=f.rows;
  if(rows.size()==1&&rows[0][0]=="READOUT"){
    t={f.banner,rows[0][1],rows[0][2]+rows[0][3]};
  }else if(rows.size()==5&&rows[0][0]=="COMPOSE"&&rows[1][0]=="GROUP"&&
    rows[1][1]=="Stack"&&rows[1][2]=="column"&&rows[2][0]=="TEXT"&&rows[4][0]=="CLOSE"){
    if(rows[3][0]=="READOUT"&&rows[3][1]==f.banner)t={f.banner,rows[2][1],rows[3][2]+rows[3][3]};
    else if(rows[3][0]=="TEXT")t={f.banner,rows[2][1],rows[3][1]};
    else return {Error::InvalidFrame,"128x64 body must be one Readout matching the heading, or one Text value"};
  }else{
    return {Error::InvalidFrame,"128x64 requires one Readout, or a column Stack with status and one value"};
  }
  if(!fits_mono_text(t.heading,LV_FONT_DEFAULT,17)||!fits_mono_text(t.status,LV_FONT_DEFAULT,19)||
      !fits_mono_text(t.value,medium_font(),22))
    return {Error::Limit,"128x64 heading, status or value does not fit the native font"};
  return {};
}
} // namespace

struct Panel::Impl {
  explicit Impl(Panel& p) : owner(p) {}
  Panel& owner;
  lv_obj_t* screen=nullptr;
  lv_obj_t* scroll_surface=nullptr;
  Viewport view{};
  Theme theme{};
  MonoText mono_content{"SPECTRE","WAITING","--"};
  bool mono() const noexcept {return view.width==mono_width&&view.height==mono_height;}
  bool pending_theme=false;
  bool keep_scroll=false;
  bool compact() const noexcept { return view.width!=W||view.height!=H; }
  bool press=false,ready=false,pending_render=false,pending_ready=false,failed=false,ignore_edit=false;
  Phase phase=Phase::Idle;
  std::string document;
  std::string banner="Waiting for OpenUI";
  std::vector<Row> current;
  struct LevelState{ int value; bool touched; };
  std::map<std::string,LevelState> levels;
  std::string current_level;
  lv_obj_t *control=nullptr,*level_label=nullptr,*status=nullptr,*apply_control=nullptr;
  int applied=-1;
  std::uint32_t commits=0;
  void replace(bool enable){
    if(press){pending_render=true;pending_ready=enable;ready=false;}
    else {ready=enable;render();}
  }
static lv_color_t color(unsigned v){return lv_color_hex(v);}
static lv_obj_t* label(lv_obj_t* p,const std::string& s,int x,int y,unsigned c,const lv_font_t* font=LV_FONT_DEFAULT){
  auto* o=lv_label_create(p);lv_label_set_text(o,s.c_str());lv_obj_set_pos(o,x,y);
  lv_obj_set_style_text_color(o,color(c),0);lv_obj_set_style_text_font(o,font,0);return o;
}
static lv_obj_t* box(lv_obj_t* p,int x,int y,int w,int h,unsigned c,int radius){
  auto* o=lv_obj_create(p);lv_obj_remove_style_all(o);lv_obj_set_pos(o,x,y);lv_obj_set_size(o,w,h);
  lv_obj_set_style_bg_color(o,color(c),0);lv_obj_set_style_bg_opa(o,LV_OPA_COVER,0);lv_obj_set_style_radius(o,radius,0);return o;
}
bool editorial() const noexcept {return theme.type==TypeScale::Editorial;}
const lv_font_t* title_font() const noexcept {
  return editorial()||compact()?medium_font():large_font();
}
const lv_font_t* content_font(const std::string& size) const noexcept {
  return size=="2"?(editorial()?medium_font():large_font()):
    size=="1"&&!editorial()?medium_font():LV_FONT_DEFAULT;
}
void focus_ring(lv_obj_t* o) const {
  if(!editorial())return;
  lv_obj_set_style_outline_color(o,color(theme.accent),LV_STATE_FOCUS_KEY);
  lv_obj_set_style_outline_width(o,2,LV_STATE_FOCUS_KEY);
  lv_obj_set_style_outline_pad(o,2,LV_STATE_FOCUS_KEY);
}
void style_control(lv_obj_t* o) const {
  lv_obj_set_style_bg_color(o,color(theme.accent),LV_PART_INDICATOR);
  lv_obj_set_style_bg_color(o,color(theme.accent),LV_PART_KNOB);
  if(editorial())lv_obj_set_style_bg_color(o,color(theme.inactive),LV_PART_MAIN);
  focus_ring(o);
}
void plot(lv_obj_t* chart,const Row& f) const {
  lv_obj_set_style_bg_opa(chart,LV_OPA_TRANSP,0);lv_obj_set_style_border_width(chart,0,0);
  lv_obj_set_style_pad_all(chart,0,0);lv_chart_set_div_line_count(chart,0,0);
  // LVGL 9.4's line renderer assumes at least two points.
  const bool trace=theme.history_style==HistoryStyle::Line&&f.size()>3;
  lv_chart_set_type(chart,trace?LV_CHART_TYPE_LINE:LV_CHART_TYPE_BAR);
  lv_chart_set_point_count(chart,static_cast<uint32_t>(f.size()-2));
  if(trace){
    lv_obj_set_style_width(chart,0,LV_PART_INDICATOR);
    lv_obj_set_style_height(chart,0,LV_PART_INDICATOR);
    lv_obj_set_style_line_width(chart,2,LV_PART_ITEMS);
  }
  lv_chart_set_range(chart,LV_CHART_AXIS_PRIMARY_Y,0,100);
  auto* series=lv_chart_add_series(chart,color(theme.history),LV_CHART_AXIS_PRIMARY_Y);
  for(size_t j=2;j<f.size();j++)lv_chart_set_next_value(chart,series,std::atoi(f[j].c_str()));
}
static void on_surface_delete(lv_event_t* e) noexcept{
  auto& self=*static_cast<Impl*>(lv_event_get_user_data(e));
  self.screen=self.scroll_surface=self.control=self.level_label=self.status=self.apply_control=nullptr;
  self.phase=Phase::Idle;
}
static void on_level(lv_event_t* e){
  auto& self=*static_cast<Impl*>(lv_event_get_user_data(e));
  if(!self.control||self.ignore_edit||self.current_level.empty())return;
  auto it=self.levels.find(self.current_level);
  if(it==self.levels.end())return;
  auto& s=it->second;s.value=lv_slider_get_value(self.control);s.touched=true;
  if(self.level_label)lv_label_set_text(self.level_label,(std::to_string(s.value)+"%").c_str());
}
static void on_apply(lv_event_t* e){
  auto& self=*static_cast<Impl*>(lv_event_get_user_data(e));
  if(!self.ready||!self.control||self.current_level.empty())return;
  self.applied=lv_slider_get_value(self.control);
  if(self.commits<std::numeric_limits<std::uint32_t>::max())++self.commits;
  if(self.status)lv_label_set_text(self.status,("APPLIED "+std::to_string(self.applied)+"%").c_str());
  if(self.owner.callback_)self.owner.callback_(self.owner.context_,
    {self.owner.generation_,self.document,self.current_level,"apply_level",self.applied});
}
// Composed documents use LVGL flex containers instead of fixed desktop rows.
static void flex(lv_obj_t* o,bool row,int gap){
  lv_obj_set_layout(o,LV_LAYOUT_FLEX);
  lv_obj_set_flex_flow(o,row?LV_FLEX_FLOW_ROW:LV_FLEX_FLOW_COLUMN);
  lv_obj_set_flex_align(o,LV_FLEX_ALIGN_START,LV_FLEX_ALIGN_START,LV_FLEX_ALIGN_START);
  lv_obj_set_style_pad_row(o,gap,0);lv_obj_set_style_pad_column(o,gap,0);
}
static void child_width(lv_obj_t* o,bool row){
  lv_obj_set_width(o,row?0:lv_pct(100));
  if(row)lv_obj_set_flex_grow(o,1);
}
static lv_obj_t* plain(lv_obj_t* p){
  auto* o=lv_obj_create(p);lv_obj_remove_style_all(o);
  lv_obj_remove_flag(o,LV_OBJ_FLAG_SCROLLABLE);
  lv_obj_remove_flag(o,LV_OBJ_FLAG_CLICKABLE);
  return o;
}
static void text_width(lv_obj_t* o,int width){
  lv_obj_set_width(o,width);lv_label_set_long_mode(o,LV_LABEL_LONG_DOT);
}
void composed(lv_obj_t* screen,bool has_groups,int scroll_y){
  const auto small=compact();
  const int margin=small?10:22,top=small?54:76,bottom=small?8:10;
  auto* viewport=plain(screen);scroll_surface=viewport;
  lv_obj_set_pos(viewport,margin,top);lv_obj_set_size(viewport,view.width-2*margin,view.height-top-bottom);
  lv_obj_add_flag(viewport,LV_OBJ_FLAG_SCROLLABLE);
  lv_obj_set_scroll_dir(viewport,LV_DIR_VER);
  lv_obj_set_scrollbar_mode(viewport,LV_SCROLLBAR_MODE_AUTO);
  flex(viewport,false,small?6:0);
  std::vector<std::pair<lv_obj_t*,bool>> parents{{viewport,false}};
  for(size_t i=has_groups?1:0;i<current.size();i++){
    const auto& f=current[i];if(f.empty())continue;
    auto [p,row]=parents.back();
    if(f[0]=="GROUP"&&f.size()==5&&parents.size()<8){
      auto* o=plain(p);child_width(o,row);lv_obj_set_height(o,LV_SIZE_CONTENT);
      const bool child_row=f[2]=="row"&&(!small||view.width>=300);
      const int gap=std::clamp(std::atoi(f[3].c_str()),0,24);
      if(f[1]=="Card"){
        lv_obj_set_style_pad_all(o,9,0);
        if(f[4]!="ghost"){
          lv_obj_set_style_bg_color(o,color(theme.card),0);
          lv_obj_set_style_bg_opa(o,LV_OPA_COVER,0);
        }
        if(f[4]=="outline"){
          lv_obj_set_style_border_color(o,color(theme.border),0);
          lv_obj_set_style_border_width(o,1,0);
        }
        lv_obj_set_style_radius(o,theme.card_radius,0);
      }
      flex(o,child_row,gap);parents.emplace_back(o,child_row);
    }else if(f[0]=="CLOSE"&&parents.size()>1){
      parents.pop_back();
    }else if(f[0]=="TEXT"&&f.size()==3){
      const auto* font=content_font(f[2]);
      auto* o=label(p,f[1],0,0,theme.text,font);child_width(o,row);lv_label_set_long_mode(o,LV_LABEL_LONG_WRAP);
    }else if(f[0]=="READOUT"&&f.size()==4){
      auto* o=plain(p);child_width(o,row);lv_obj_set_height(o,46);
      auto* title=label(o,f[1],0,1,theme.muted);text_width(title,lv_pct(100));
      auto* val=label(o,f[2]+f[3],0,18,theme.text,medium_font());text_width(val,lv_pct(100));
    }else if(f[0]=="LEVEL"&&f.size()==4&&!control){
      auto* o=plain(p);child_width(o,row);lv_obj_set_height(o,48);
      current_level=f[1];const int initial=std::clamp(std::atoi(f[3].c_str()),0,100);
      auto [iter,inserted]=levels.try_emplace(current_level,LevelState{initial,false});
      if(!inserted&&!iter->second.touched)iter->second.value=initial;
      auto* title=label(o,f[2],2,2,theme.label);text_width(title,lv_pct(75));
      level_label=label(o,std::to_string(iter->second.value)+"%",0,0,theme.accent);
      lv_obj_align(level_label,LV_ALIGN_TOP_RIGHT,-3,2);
      control=lv_slider_create(o);lv_obj_set_size(control,lv_pct(93),9);
      lv_obj_align(control,LV_ALIGN_BOTTOM_MID,0,-10);
      lv_slider_set_range(control,0,100);lv_slider_set_value(control,iter->second.value,LV_ANIM_OFF);
      style_control(control);
      lv_obj_add_event_cb(control,on_level,LV_EVENT_VALUE_CHANGED,this);
    }else if(f[0]=="HISTORY"&&f.size()>2){
      auto* o=plain(p);child_width(o,row);lv_obj_set_height(o,58);
      auto* title=label(o,f[1],2,1,theme.label);text_width(title,lv_pct(100));
      auto* chart=lv_chart_create(o);lv_obj_set_pos(chart,0,19);lv_obj_set_size(chart,lv_pct(100),36);
      plot(chart,f);
    }else if((f[0]=="APPLY"||f[0]=="INERT")&&f.size()==2){
      const bool is_apply=f[0]=="APPLY"&&!apply_control;
      const bool active=is_apply&&ready;
      auto* o=lv_button_create(p);child_width(o,row);lv_obj_set_height(o,34);
      lv_obj_set_style_bg_color(o,color(active?theme.accent:theme.inactive),0);
      lv_obj_set_style_pad_hor(o,8,0);
      auto* txt=label(o,is_apply&&!ready?(failed?"Apply locked":"Waiting for stream"):f[1],0,0,active?theme.on_accent:theme.label);
      focus_ring(o);
      text_width(txt,lv_pct(100));lv_obj_set_style_text_align(txt,LV_TEXT_ALIGN_CENTER,0);
      lv_obj_center(txt);if(!active)lv_obj_add_state(o,LV_STATE_DISABLED);
      if(is_apply){apply_control=o;lv_obj_add_event_cb(o,on_apply,LV_EVENT_CLICKED,this);}
    }
  }
  if(scroll_y>0){lv_obj_update_layout(screen);lv_obj_scroll_to_y(viewport,scroll_y,LV_ANIM_OFF);}
}
// Geometry uses actual widgets (including nesting and scroll offset), never a
// fixture-specific set of coordinates. The WASM host exposes these indices.
int hitCoordinate(int k) const noexcept {
  if(k<0||k>4)return -1;
  auto* obj=k<=2?control:apply_control;
  if(!obj)return -1;
  lv_area_t a;lv_obj_get_coords(obj,&a);
  const int x=(a.x1+a.x2)/2, y=(a.y1+a.y2)/2;
  const auto* display=lv_obj_get_display(screen);
  if(!display||x<0||x>=lv_display_get_horizontal_resolution(display)||y<0||y>=lv_display_get_vertical_resolution(display))return -1;
  for(auto* parent=lv_obj_get_parent(obj);parent;parent=lv_obj_get_parent(parent)){
    lv_area_t clip;lv_obj_get_content_coords(parent,&clip);
    if(x<clip.x1||x>clip.x2||y<clip.y1||y>clip.y2)return -1;
  }
  switch(k){case 0:return a.x1;case 1:return a.x2;case 2:return y;case 3:return x;default:return y;}
}
void render(bool theme_only=false){
  if(mono()){
    lv_obj_clean(screen);lv_obj_remove_flag(screen,LV_OBJ_FLAG_SCROLLABLE);
    lv_obj_set_style_bg_color(screen,color(0x000000),0);
    const auto& heading=current.empty()?std::string("SPECTRE"):mono_content.heading;
    const auto& status_text=failed?std::string("STREAM FAILED"):current.empty()?std::string("WAITING"):mono_content.status;
    const auto& value=current.empty()?std::string("--"):mono_content.value;
    label(screen,heading,mono_margin,2,0xffffff);
    box(screen,mono_margin,19,mono_width-2*mono_margin,1,0xffffff,0);
    label(screen,status_text,mono_margin,23,0xffffff);
    label(screen,value,mono_margin,42,0xffffff,medium_font());
    lv_obj_update_layout(screen);
    return;
  }
  const auto scroll_y=keep_scroll&&scroll_surface?lv_obj_get_scroll_y(scroll_surface):0;
  const auto small=compact();
  ignore_edit=false;keep_scroll=true;
  lv_obj_clean(screen);lv_obj_remove_flag(screen,LV_OBJ_FLAG_SCROLLABLE);
  lv_obj_set_style_bg_color(screen,color(theme.surface),0);
  scroll_surface=control=level_label=status=apply_control=nullptr;current_level.clear();
  const std::string status_text=failed?"STREAM FAILED":applied>=0?"APPLIED "+std::to_string(applied)+"%":
    ready?"STREAM COMPLETE":"RECEIVING OPENUI";
  if(small){
    label(screen,"SPECTRE",10,8,theme.accent);
    status=label(screen,status_text,76,8,failed?theme.failure:theme.status);
    text_width(status,view.width-86);
    auto* heading=label(screen,banner,10,27,theme.heading,title_font());
    text_width(heading,view.width-20);
  }else{
    label(screen,editorial()?"SPECTRE / OPENUI":"SPECTRE / OPENUI ON LVGL",22,15,theme.accent);
    status=label(screen,status_text,305,15,failed?theme.failure:theme.status);
    auto* heading=label(screen,banner,21,editorial()?41:36,theme.heading,title_font());text_width(heading,438);
  }
  const bool has_groups=!current.empty()&&!current[0].empty()&&current[0][0]=="COMPOSE";
  if(small||has_groups){
    composed(screen,has_groups,small||theme_only?scroll_y:0);lv_obj_update_layout(screen);return;
  }
  int y=77;
  for(const auto& f:current){
    if(f[0]=="READOUT"&&f.size()==4&&y+54<H){
      auto* o=box(screen,22,y,436,49,theme.card,theme.card_radius);
      label(o,f[1],13,16,theme.muted);label(o,f[2]+f[3],324,editorial()?14:7,theme.text,editorial()?medium_font():large_font()); y+=57;
    }else if(f[0]=="LEVEL"&&f.size()==4&&!control&&y+64<H){
      auto* o=box(screen,22,y,436,60,theme.card,theme.card_radius);
      current_level=f[1];int initial=std::atoi(f[3].c_str());
      auto [iter,inserted]=levels.try_emplace(current_level,LevelState{initial,false});
      if(!inserted&&!iter->second.touched) iter->second.value=initial;
      label(o,f[2],14,7,theme.label);level_label=label(o,std::to_string(iter->second.value)+"%",378,7,theme.accent);
      control=lv_slider_create(o);lv_obj_set_pos(control,17,34);lv_obj_set_size(control,400,9);
      lv_slider_set_range(control,0,100);lv_slider_set_value(control,iter->second.value,LV_ANIM_OFF);
      style_control(control);
      lv_obj_add_event_cb(control,on_level,LV_EVENT_VALUE_CHANGED,this);y+=68;
    }else if(f[0]=="HISTORY"&&f.size()>2&&y+78<H){
      auto* o=box(screen,22,y,436,74,theme.card,theme.card_radius);
      label(o,f[1],14,6,theme.label);
      auto* chart=lv_chart_create(o);lv_obj_set_pos(chart,14,24);lv_obj_set_size(chart,408,42);
      plot(chart,f);
      y+=82;
    }else if(f[0]=="APPLY"&&f.size()==2&&y+34<H){
      auto* o=lv_button_create(screen);lv_obj_set_pos(o,22,y);lv_obj_set_size(o,436,34);
      lv_obj_set_style_bg_color(o,color(ready?theme.accent:theme.inactive),0);
      auto* txt=label(o,failed?"Apply locked":ready?f[1]:"Waiting for stream",0,0,ready?theme.on_accent:theme.label);
      focus_ring(o);lv_obj_center(txt);if(!ready)lv_obj_add_state(o,LV_STATE_DISABLED);
      apply_control=o;lv_obj_add_event_cb(o,on_apply,LV_EVENT_CLICKED,this);y+=41;
    }
  }
  lv_obj_update_layout(screen);
}

};

Panel::~Panel(){detach();}
Result Panel::attach(lv_obj_t* parent){return attach(parent,{});}
Result Panel::attach(lv_obj_t* parent,Viewport viewport){
  if(impl_&&impl_->screen)return {Error::AlreadyAttached,"Panel already attached"};
  if(impl_)detach();
  if(!parent)return {Error::NotAttached,"Expected a valid LVGL parent"};
  lv_obj_update_layout(parent);
  const bool is_mono=viewport.width==mono_width&&viewport.height==mono_height;
  if((!is_mono&&(viewport.width<200||viewport.height<180||viewport.width>1024||viewport.height>1024))||
    viewport.width>lv_obj_get_content_width(parent)||viewport.height>lv_obj_get_content_height(parent))
    return {Error::InvalidViewport,"Viewport must be 128x64 or 200–1024 × 180–1024, and fit the LVGL parent"};
  auto* impl=new(std::nothrow) Impl(*this);
  if(!impl)return {Error::Allocation,"Could not allocate Panel"};
  impl->screen=lv_obj_create(parent);
  if(!impl->screen){delete impl;return {Error::Allocation,"Could not create LVGL surface"};}
  lv_obj_remove_style_all(impl->screen);
  impl->view=viewport;
  lv_obj_set_size(impl->screen,viewport.width,viewport.height);
  lv_obj_set_pos(impl->screen,0,0);
  lv_obj_set_style_bg_opa(impl->screen,LV_OPA_COVER,0);
  lv_obj_remove_flag(impl->screen,LV_OBJ_FLAG_CLICKABLE);
  impl_=impl;
  lv_obj_add_event_cb(impl->screen,Impl::on_surface_delete,LV_EVENT_DELETE,impl);
  impl_->render();
  return {};
}
void Panel::detach() noexcept{
  if(!impl_)return;
  if(impl_->screen)lv_obj_delete(impl_->screen);
  delete impl_;impl_=nullptr;
}
Result Panel::set_theme(Theme theme){
  if(!impl_||!impl_->screen)return {Error::NotAttached,"Attach before choosing a theme"};
  const auto rgb=theme.surface|theme.card|theme.border|theme.heading|theme.text|theme.muted|
    theme.label|theme.status|theme.failure|theme.accent|theme.on_accent|theme.history|theme.inactive;
  if(rgb>0xffffff||theme.card_radius>24||
    (theme.type!=TypeScale::Classic&&theme.type!=TypeScale::Editorial)||
    (theme.history_style!=HistoryStyle::Bars&&theme.history_style!=HistoryStyle::Line))
    return {Error::InvalidTheme,"Expected RGB24 colors, supported type/chart style and radius 0–24"};
  auto& i=*impl_;
  i.theme=theme;
  if(i.press)i.pending_theme=true;
  else i.render(true);
  return {};
}
void Panel::on_action(ActionCallback callback,void* context) noexcept{callback_=callback;context_=context;}
Result Panel::begin(std::string_view id,Start mode,Generation& token){
  if(!impl_||!impl_->screen)return {Error::NotAttached,"Attach before beginning a stream"};
  if(!identity(id))return {Error::InvalidIdentity,"Document ID must be stable ASCII [A-Za-z0-9._:-] (1–64 bytes)"};
  auto& i=*impl_;
  if(mode==Start::Retry&&(i.phase!=Phase::Interrupted||i.document!=id))
    return {Error::WrongRetry,"Retry requires the same interrupted document"};
  if(mode==Start::Fresh)i.levels.clear();
  if(generation_==std::numeric_limits<Generation>::max())return {Error::Limit,"Generation space exhausted"};
  token=++generation_;
  i.document.assign(id.data(),id.size());
  i.phase=Phase::Receiving;i.failed=false;i.ignore_edit=i.press;
  i.applied=-1;i.commits=0;i.keep_scroll=false;
  i.banner="Waiting for OpenUI";i.current.clear();i.replace(false);
  return {};
}
Result Panel::submit(Generation token,FrameV1 frame){
  if(!impl_||!impl_->screen)return {Error::NotAttached,"Attach before beginning a stream"};
  if(!token||token!=generation_)return {Error::StaleGeneration,"Snapshot does not belong to this generation"};
  auto& i=*impl_;
  if(i.phase!=Phase::Receiving)return {Error::StreamClosed,"Stream is not receiving"};
  CheckedFrame next;
  auto result=parse(frame,next);
  if(result&&i.levels.size()>=32&&!next.control.empty()&&!i.levels.count(next.control))
    result={Error::Limit,"Too many distinct Level IDs in this document"};
  MonoText mono_content;
  if(result&&i.mono())result=mono_text(next,mono_content);
  if(!result){interrupt(token);return result;}
  if(i.mono())i.mono_content=std::move(mono_content);
  i.banner=std::move(next.banner);i.current=std::move(next.rows);
  if(next.final)i.phase=Phase::Ready;
  i.replace(next.final);
  return {};
}
Result Panel::replace_read_only(std::string_view id,FrameV1 frame,Generation& token){
  if(!impl_||!impl_->screen)return {Error::NotAttached,"Attach before replacing a layout"};
  if(!identity(id))return {Error::InvalidIdentity,"Document ID must be stable ASCII [A-Za-z0-9._:-] (1–64 bytes)"};
  auto& i=*impl_;
  if(i.press||i.phase==Phase::Receiving)return {Error::Busy,"An input gesture or stream is still active"};
  CheckedFrame next;
  auto r=parse(frame,next);
  if(!r)return r;
  if(!next.final)return {Error::NotFinal,"A layout replacement requires END|1"};
  if(!next.control.empty())return {Error::NotReadOnly,"A layout replacement cannot contain Level or Apply"};
  MonoText mono_content;
  if(i.mono()){
    r=mono_text(next,mono_content);
    if(!r)return r;
  }
  if(generation_==std::numeric_limits<Generation>::max())return {Error::Limit,"Generation space exhausted"};
  token=++generation_;
  i.document.assign(id.data(),id.size());
  i.levels.clear();
  i.applied=-1;i.commits=0;i.keep_scroll=false;i.failed=false;i.phase=Phase::Ready;
  if(i.mono())i.mono_content=std::move(mono_content);
  i.banner=std::move(next.banner);i.current=std::move(next.rows);
  i.replace(true);
  return {};
}
Result Panel::interrupt(Generation token){
  if(!impl_||!impl_->screen)return {Error::NotAttached,"Attach before interrupting"};
  if(!token||token!=generation_)return {Error::StaleGeneration,"Interrupt does not belong to this generation"};
  auto& i=*impl_;
  if(i.phase==Phase::Interrupted)return {};
  if(i.phase!=Phase::Receiving)return {Error::StreamClosed,"Stream is not receiving"};
  i.phase=Phase::Interrupted;i.failed=true;i.replace(false);
  return {};
}
void Panel::pointer_active(bool down){
  if(!impl_||!impl_->screen)return;
  auto& i=*impl_;i.press=down;
  if(!down&&(i.pending_render||i.pending_theme)){
    const bool theme_only=!i.pending_render;
    if(i.pending_render)i.ready=i.pending_ready;
    i.pending_render=i.pending_theme=false;i.render(theme_only);
  }
}
State Panel::state() const noexcept{
  if(!impl_||!impl_->screen)return {};
  const auto& i=*impl_;
  State s;
  s.phase=i.phase==Phase::Ready&&!i.ready?Phase::Receiving:i.phase;
  s.level=i.control?lv_slider_get_value(i.control):-1;
  s.applied=i.applied;s.commits=i.commits;
  const auto it=i.levels.find(i.current_level);s.touched=it!=i.levels.end()&&it->second.touched;
  for(int k=0;k<5;k++)s.geometry[k]=i.hitCoordinate(k);
  return s;
}
} // namespace spectre
