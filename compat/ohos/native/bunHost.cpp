#include <cerrno>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <fcntl.h>
#include <mutex>
#include <pthread.h>
#include <stdexcept>
#include <string>
#include <sys/socket.h>
#include <unistd.h>

extern "C" uint32_t bunEmbedVersion();
extern "C" int bunRun(int argc, const char **argv);

namespace {
using HostCallback = void (*)(void *, int, const char *);

struct HostState {
  std::string nativeDir, programDir, dataDir, cacheDir;
  HostCallback callback;
  void *callbackData;
  std::mutex mutex;
  int control = -1;
  bool stopped = false;
};

void setEnvironment(const char *name, const std::string &value) {
  if (setenv(name, value.c_str(), 1) != 0) throw std::runtime_error(std::string("无法设置 ") + name + "：" + std::strerror(errno));
}

void sendCommand(int control, char command) {
  ssize_t result;
  do result = send(control, &command, 1, MSG_NOSIGNAL); while (result < 0 && errno == EINTR);
  if (result != 1) shutdown(control, SHUT_RDWR);
}

struct Engine {
  std::string programDir, dataDir, cacheDir, entry, descriptor;
  const char *arguments[6] = {"bun", "--no-install", "--no-env-file"};
  int control = -1;
  pthread_t thread{};
  std::string failure;

  static void disconnected(void *data) {
    auto &engine = *static_cast<Engine *>(data);
    shutdown(engine.control, SHUT_RDWR);
  }

  static void *run(void *data) {
    auto &engine = *static_cast<Engine *>(data);
    int code;
    // bunRun 正常结束也会调用 pthread_exit，清理函数负责唤醒等待服务消息的线程。
    pthread_cleanup_push(disconnected, data);
    code = bunRun(5, engine.arguments);
    if (code < 0) close(std::atoi(engine.arguments[4]));
    pthread_cleanup_pop(1);
    return reinterpret_cast<void *>(static_cast<intptr_t>(code));
  }

  explicit Engine(const HostState &state) : programDir(state.programDir), dataDir(state.dataDir),
      cacheDir(state.cacheDir), entry(programDir + "/host.js") {
    if (bunEmbedVersion() != 1) throw std::runtime_error("Bun 嵌入接口版本不匹配");
    setEnvironment("TOONFLOW_NATIVE_DIR", state.nativeDir);
    setEnvironment("TOONFLOW_PLATFORM", "ohos");
    setEnvironment("TOONFLOW_MOBILE_RESOURCES", programDir);
    setEnvironment("TOONFLOW_MOBILE_DATA_DIR", dataDir);
    setEnvironment("TOONFLOW_DATA_DIR", dataDir);
    setEnvironment("BUN_DESTRUCT_VM_ON_EXIT", "1");
    setEnvironment("TMPDIR", cacheDir);
    setEnvironment("HOME", dataDir.substr(0, dataDir.find_last_of('/')));
    int sockets[2];
    if (socketpair(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0, sockets) != 0) throw std::runtime_error("无法创建 Bun 控制通道");
    for (int &fd : sockets) {
      if (fd > STDERR_FILENO) continue;
      const auto next = fcntl(fd, F_DUPFD_CLOEXEC, STDERR_FILENO + 1);
      if (next < 0) {
        close(sockets[0]);
        close(sockets[1]);
        throw std::runtime_error("无法分配 Bun 控制通道描述符");
      }
      close(fd);
      fd = next;
    }
    control = sockets[0];
    descriptor = std::to_string(sockets[1]);
    arguments[3] = entry.c_str();
    arguments[4] = descriptor.c_str();
    pthread_attr_t attributes;
    int result = pthread_attr_init(&attributes);
    if (result == 0) {
      result = pthread_attr_setstacksize(&attributes, 32 * 1024 * 1024);
      if (result == 0) result = pthread_create(&thread, &attributes, run, this);
      pthread_attr_destroy(&attributes);
    }
    if (result != 0) {
      close(sockets[0]);
      close(sockets[1]);
      throw std::runtime_error("无法创建 Bun 线程：" + std::string(std::strerror(result)));
    }
  }

  void serve(HostState &state) {
    if (!failure.empty()) throw std::runtime_error(failure);
    if (programDir != state.programDir || dataDir != state.dataDir || cacheDir != state.cacheDir) {
      throw std::runtime_error("Bun 运行目录已更改，请退出后重新打开应用");
    }
    {
      std::lock_guard<std::mutex> lock(state.mutex);
      if (state.stopped) return;
      sendCommand(control, 1);
      state.control = control;
    }
    // 与 host.ts 通过应用内 socketpair 通信，启动令牌不经过日志、文件或可被其他应用连接的端口。
    std::string pending;
    char buffer[4096];
    for (;;) {
      const auto count = recv(control, buffer, sizeof(buffer), 0);
      if (count < 0 && errno == EINTR) continue;
      if (count <= 0) {
        void *status = nullptr;
        failure = "Bun 线程已退出，请重新打开应用";
        if (pthread_join(thread, &status) == 0) failure += "（退出码 " + std::to_string(reinterpret_cast<intptr_t>(status)) + "）";
        throw std::runtime_error(failure);
      }
      pending.append(buffer, count);
      size_t end;
      while ((end = pending.find('\n')) != std::string::npos) {
        const auto line = pending.substr(0, end);
        pending.erase(0, end + 1);
        if (line.empty()) continue;
        if (line[0] == '+') state.callback(state.callbackData, 1, line.c_str() + 1);
        if (line[0] == '!') state.callback(state.callbackData, 2, line.c_str() + 1);
        if (line[0] == '=') {
          state.callback(state.callbackData, 3, line.c_str() + 1);
          return;
        }
      }
      if (pending.size() > 8192) {
        failure = "Bun 控制消息过长，请重新打开应用";
        shutdown(control, SHUT_RDWR);
        throw std::runtime_error(failure);
      }
    }
  }
};
}

extern "C" __attribute__((visibility("default"))) void *createBunHost(const char *nativeDir, const char *programDir,
  const char *dataDir, const char *cacheDir, HostCallback callback, void *callbackData) {
  try {
    return new HostState{nativeDir, programDir, dataDir, cacheDir, callback, callbackData};
  } catch (...) {
    return nullptr;
  }
}

extern "C" __attribute__((visibility("default"))) void stopBunHost(void *handle) {
  auto &state = *static_cast<HostState *>(handle);
  std::lock_guard<std::mutex> lock(state.mutex);
  if (state.stopped) return;
  state.stopped = true;
  if (state.control >= 0) sendCommand(state.control, 0);
}

extern "C" __attribute__((visibility("default"))) void runBunHost(void *handle) {
  auto &state = *static_cast<HostState *>(handle);
  try {
    // ACT: runtime.cpp 串行调用。Bun 保留 argv 和全局状态直到进程结束，不能析构或 dlclose。
    static auto engine = new Engine(state);
    engine->serve(state);
  } catch (const std::exception &error) {
    state.callback(state.callbackData, 2, error.what());
  } catch (...) {
    state.callback(state.callbackData, 2, "运行 Bun 服务失败");
  }
}

extern "C" __attribute__((visibility("default"))) void destroyBunHost(void *handle) {
  delete static_cast<HostState *>(handle);
}
