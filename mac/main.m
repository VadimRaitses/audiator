#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>

@interface Launcher : NSObject <NSApplicationDelegate, WKUIDelegate, WKNavigationDelegate, WKDownloadDelegate>
@property(strong) NSTask *server;
@property(strong) NSWindow *window;
@property(strong) NSURL *url;
@end

@implementation Launcher
- (void)fail:(NSString *)reason {
  NSAlert *alert = [NSAlert new];
  alert.messageText = @"Audiator could not start";
  alert.informativeText = reason;
  [alert runModal];
  [NSApp terminate:nil];
}

- (void)applicationDidFinishLaunching:(NSNotification *)notification {
  NSString *resources = NSBundle.mainBundle.resourcePath;
  NSString *data = [NSHomeDirectory() stringByAppendingPathComponent:@"Library/Application Support/Audiator"];
  NSError *error = nil;
  if (![NSFileManager.defaultManager createDirectoryAtPath:data withIntermediateDirectories:YES attributes:nil error:&error]) {
    [self fail:error.localizedDescription];
    return;
  }
  self.server = [NSTask new];
  self.server.executableURL = [NSURL fileURLWithPath:[NSBundle.mainBundle.executablePath.stringByDeletingLastPathComponent stringByAppendingPathComponent:@"node"]];
  self.server.arguments = @[[resources stringByAppendingPathComponent:@"index.js"]];
  self.server.currentDirectoryURL = [NSURL fileURLWithPath:resources];
  NSMutableDictionary *env = [NSProcessInfo.processInfo.environment mutableCopy];
  env[@"AUDIATOR_DESKTOP"] = @"1";
  env[@"AUDIATOR_DATA_DIR"] = data;
  env[@"PATH"] = [@"/opt/homebrew/bin:/usr/local/bin:" stringByAppendingString:env[@"PATH"] ?: @"/usr/bin:/bin"];
  self.server.environment = env;
  NSPipe *pipe = [NSPipe pipe];
  self.server.standardOutput = pipe;
  if (![self.server launchAndReturnError:&error]) {
    [self fail:error.localizedDescription];
    return;
  }
  NSString *line = [[NSString alloc] initWithData:pipe.fileHandleForReading.availableData encoding:NSUTF8StringEncoding];
  self.url = [NSURL URLWithString:[line stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet]];
  if (![self.url.host isEqualToString:@"127.0.0.1"] || !self.url.port) {
    [self fail:@"The local music service did not start."];
    return;
  }
  self.server.terminationHandler = ^(NSTask *task) {
    dispatch_async(dispatch_get_main_queue(), ^{ [NSApp terminate:nil]; });
  };
  self.window = [[NSWindow alloc] initWithContentRect:NSMakeRect(0,0,1240,760)
    styleMask:NSWindowStyleMaskTitled|NSWindowStyleMaskClosable|NSWindowStyleMaskResizable|NSWindowStyleMaskMiniaturizable
    backing:NSBackingStoreBuffered defer:NO];
  self.window.releasedWhenClosed = NO;
  self.window.title = @"Audiator";
  self.window.contentMinSize = NSMakeSize(850,520);
  [self.window center];
  WKWebView *view = [[WKWebView alloc] initWithFrame:self.window.contentView.bounds];
  view.UIDelegate = self;
  view.navigationDelegate = self;
  self.window.contentView = view;
  [view loadRequest:[NSURLRequest requestWithURL:self.url]];
  [self.window makeKeyAndOrderFront:nil];
  [NSApp activateIgnoringOtherApps:YES];
}

- (void)webView:(WKWebView *)view decidePolicyForNavigationAction:(WKNavigationAction *)action decisionHandler:(void (^)(WKNavigationActionPolicy))done {
  NSURL *url = action.request.URL;
  if (action.shouldPerformDownload && [url.scheme isEqualToString:@"blob"]) {
    done(WKNavigationActionPolicyDownload);
    return;
  }
  if (action.navigationType == WKNavigationTypeLinkActivated && [url.scheme isEqual:@"https"] &&
      [url.host isEqual:@"www.google.com"] && [url.path isEqual:@"/search"]) {
    [NSWorkspace.sharedWorkspace openURL:url];
    done(WKNavigationActionPolicyCancel);
    return;
  }
  BOOL local = [url.scheme isEqual:self.url.scheme] && [url.host isEqual:self.url.host] && [url.port isEqual:self.url.port];
  done(local ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
}
- (void)webView:(WKWebView *)view navigationAction:(WKNavigationAction *)action didBecomeDownload:(WKDownload *)download {
  download.delegate = self;
}
- (void)download:(WKDownload *)download decideDestinationUsingResponse:(NSURLResponse *)response suggestedFilename:(NSString *)filename completionHandler:(void (^)(NSURL *))done {
  NSSavePanel *panel = [NSSavePanel savePanel];
  panel.nameFieldStringValue = filename.lastPathComponent;
  [panel beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse result){
    done(result == NSModalResponseOK ? panel.URL : nil);
  }];
}
- (void)webView:(WKWebView *)view runOpenPanelWithParameters:(WKOpenPanelParameters *)params initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(NSArray<NSURL *> *))done {
  NSOpenPanel *panel = [NSOpenPanel openPanel];
  [panel beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse result){
    done(result == NSModalResponseOK ? panel.URLs : nil);
  }];
}
- (void)webView:(WKWebView *)view runJavaScriptConfirmPanelWithMessage:(NSString *)message initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(BOOL))done {
  NSAlert *alert = [NSAlert new];
  alert.messageText = message;
  [alert addButtonWithTitle:@"Cancel"];
  [alert addButtonWithTitle:@"Continue"];
  done([alert runModal] == NSAlertSecondButtonReturn);
}
- (void)webView:(WKWebView *)view runJavaScriptTextInputPanelWithPrompt:(NSString *)prompt defaultText:(NSString *)text initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(NSString *))done {
  NSAlert *alert = [NSAlert new];
  alert.messageText = prompt;
  NSTextField *field = [[NSTextField alloc] initWithFrame:NSMakeRect(0,0,300,24)];
  field.stringValue = text ?: @"";
  alert.accessoryView = field;
  [alert addButtonWithTitle:@"OK"];
  [alert addButtonWithTitle:@"Cancel"];
  alert.window.initialFirstResponder = field;
  done([alert runModal] == NSAlertFirstButtonReturn ? field.stringValue : nil);
}
- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)app { return YES; }
- (void)applicationWillTerminate:(NSNotification *)notification {
  self.server.terminationHandler = nil;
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
    NSMenuItem *edit = [menu addItemWithTitle:@"Edit" action:nil keyEquivalent:@""];
    edit.submenu = [[NSMenu alloc] initWithTitle:@"Edit"];
    [edit.submenu addItemWithTitle:@"Undo" action:@selector(undo:) keyEquivalent:@"z"];
    [edit.submenu addItemWithTitle:@"Cut" action:@selector(cut:) keyEquivalent:@"x"];
    [edit.submenu addItemWithTitle:@"Copy" action:@selector(copy:) keyEquivalent:@"c"];
    [edit.submenu addItemWithTitle:@"Paste" action:@selector(paste:) keyEquivalent:@"v"];
    [edit.submenu addItemWithTitle:@"Select All" action:@selector(selectAll:) keyEquivalent:@"a"];
    app.mainMenu = menu;
    [app run];
    return 0;
  }
}
