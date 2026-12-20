#include <spectre/bridge.hpp>

namespace spectre {
Result LineBridge::start(Start mode){
  cancel();
  return panel_.begin("local",mode,token_);
}
Result LineBridge::line(std::string_view line){
  if(line=="RESET")return start(Start::Fresh);
  if(line=="RETRY")return start(Start::Retry);
  if(line=="FAIL"){cancel();return panel_.interrupt(token_);}
  if(line.find('\n')!=std::string_view::npos||line.find('\r')!=std::string_view::npos){
    cancel();panel_.interrupt(token_);
    return {Error::InvalidFrame,"Expected a single newline-free record"};
  }
  if(line.substr(0,6)=="BEGIN|"){
    if(token_==0){auto result=start(Start::Fresh);if(!result)return result;}
    pending_.clear();collecting_=true;
  }else if(!collecting_)return {Error::InvalidFrame,"Expected BEGIN"};
  if(pending_.size()+line.size()+1>max_frame_bytes){
    cancel();panel_.interrupt(token_);
    return {Error::Limit,"Snapshot exceeds the V1 byte limit"};
  }
  pending_.append(line.data(),line.size());
  pending_.push_back('\n');
  if(line.substr(0,4)!="END|")return {};
  auto result=panel_.submit(token_,{pending_});
  cancel();
  return result;
}
} // namespace spectre
