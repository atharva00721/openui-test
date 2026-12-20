#include "sdk/hosts/framebuffer.hpp"
#include <chrono>
#include <cstdio>
#include <fcntl.h>
#include <iostream>
#include <string>
#include <thread>
#include <unistd.h>

constexpr int W=spectre::width,H=spectre::height;
static spectre::host::Framebuffer host;
static const char* output=".build/frame.ppm";
static void snapshot(){
  std::string tmp=std::string(output)+".tmp";
  FILE* f=fopen(tmp.c_str(),"wb");if(!f)return;
  fprintf(f,"P6\n%d %d\n255\n",W,H);
  static std::array<uint8_t,W*H*3> rgb;
  for(size_t i=0;i<host.pixels.size();i++){
    const auto v=host.pixels[i];
    rgb[3*i]=((v>>11)&31)*255/31;rgb[3*i+1]=((v>>5)&63)*255/63;rgb[3*i+2]=(v&31)*255/31;
  }
  const auto count=fwrite(rgb.data(),1,rgb.size(),f);const int rc=fclose(f);
  if(count==rgb.size()&&!rc)rename(tmp.c_str(),output);
}
static bool line(std::string_view record){
  if(record=="QUIT")return false;
  const auto state=host.panel.state();
  if(record=="STATE"){
    std::cout<<"STATE "<<state.level<<" "<<(state.phase==spectre::Phase::Ready)<<" "<<state.applied<<" "<<state.commits<<'\n'<<std::flush;
  }else if(record=="GEOMETRY"){
    std::cout<<"GEOMETRY";for(int point:state.geometry)std::cout<<' '<<point;std::cout<<'\n'<<std::flush;
  }else{
    const auto r=host.line(record);
    if(!r)std::cerr<<"Panel: "<<r.detail<<(r.line?" (record ":"")<<(r.line?std::to_string(r.line)+")":"")<<'\n';
  }
  return true;
}
int main(int argc,char** argv){
  if(argc>1)output=argv[1];
  lv_init();
  const auto boot=host.boot();
  if(!boot){std::cerr<<boot.detail<<'\n';return 1;}
  host.panel.on_action([](void*,const spectre::Action& a){std::cout<<"APPLIED "<<a.value<<'\n'<<std::flush;});
  fcntl(0,F_SETFL,fcntl(0,F_GETFL)|O_NONBLOCK);
  std::string pending;
  auto last=std::chrono::steady_clock::now();
  bool running=true,discard=false;
  while(running){
    char buf[4096];const auto n=read(0,buf,sizeof buf);if(n==0)break;
    if(n>0)for(decltype(n+0) i=0;i<n&&running;i++){
      if(buf[i]=='\n'){
        if(!discard)running=line(pending);
        pending.clear();discard=false;
      }else if(!discard){
        if(pending.size()>=4096){host.line("FAIL");pending.clear();discard=true;}
        else pending.push_back(buf[i]);
      }
    }
    const auto now=std::chrono::steady_clock::now();
    const auto ms=std::chrono::duration_cast<std::chrono::milliseconds>(now-last).count();
    if(ms)last=now;
    if(host.tick(static_cast<uint32_t>(ms)))snapshot();
    std::this_thread::sleep_for(std::chrono::milliseconds(12));
  }
  host.close();
  return 0;
}
