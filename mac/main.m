#import <Cocoa/Cocoa.h>

@interface Launcher : NSObject <NSApplicationDelegate>
@property(strong) NSTask *server;
@property(strong) NSURL *url;
@end

@implementation Launcher
- (void)applicationDidFinishLaunching:(NSNotification *)notification {
  NSString *resources = NSBundle.mainBundle.resourcePath;
  self.server = [NSTask new];
  self.server.executableURL = [NSURL fileURLWithPath:[NSBundle.mainBundle.executablePath.stringByDeletingLastPathComponent stringByAppendingPathComponent:@"node"]];
  self.server.arguments = @[[resources stringByAppendingPathComponent:@"index.js"]];
  self.server.currentDirectoryURL = [NSURL fileURLWithPath:resources];
  NSPipe *pipe = [NSPipe pipe];
  self.server.standardOutput = pipe;
  self.server.terminationHandler = ^(NSTask *task) {
    dispatch_async(dispatch_get_main_queue(), ^{ [NSApp terminate:nil]; });
  };
  NSError *error = nil;
  if (![self.server launchAndReturnError:&error]) {
    [NSApp presentError:error];
    [NSApp terminate:nil];
    return;
  }
  NSString *line = [[NSString alloc] initWithData:pipe.fileHandleForReading.availableData encoding:NSUTF8StringEncoding];
  self.url = [NSURL URLWithString:[line stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet]];
}
- (BOOL)applicationShouldHandleReopen:(NSApplication *)app hasVisibleWindows:(BOOL)visible {
  if (self.url) [NSWorkspace.sharedWorkspace openURL:self.url];
  return YES;
}
- (void)applicationWillTerminate:(NSNotification *)notification {
  if (self.server.running) [self.server terminate];
}
@end

int main(void) {
  @autoreleasepool {
    NSApplication *app = NSApplication.sharedApplication;
    Launcher *delegate = [Launcher new];
    app.delegate = delegate;
    NSMenu *menu = [NSMenu new];
    NSMenuItem *item = [menu addItemWithTitle:@"Audiator" action:nil keyEquivalent:@""];
    item.submenu = [NSMenu new];
    [item.submenu addItemWithTitle:@"Quit Audiator" action:@selector(terminate:) keyEquivalent:@"q"];
    app.mainMenu = menu;
    [app run];
    return delegate.server.terminationStatus;
  }
}
