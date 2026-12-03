@extends('layouts.admin')

@section('title')
    Administration
@endsection

@section('content-header')
    <h1>Administrative Overview<small>A quick glance at your system.</small></h1>
    <ol class="breadcrumb">
        <li><a href="{{ route('admin.index') }}">Admin</a></li>
        <li class="active">Index</li>
    </ol>
@endsection

@section('content')
<div class="row">
    <div class="col-xs-12">
        <div class="box admin-system-information
            @if($version->isLatestPanel())
                box-success
            @else
                box-danger
            @endif
        ">
            <div class="box-header with-border">
                <h3 class="box-title">System Information</h3>
            </div>
            <div class="box-body">
                @if ($version->isLatestPanel())
                    You are running Pterodactyl Panel version <code>{{ config('app.version') }}</code>. Your panel is up-to-date!
                @else
                    Your panel is <strong>not up-to-date!</strong> The latest version is <a href="https://github.com/Pterodactyl/Panel/releases/v{{ $version->getPanel() }}" target="_blank"><code>{{ $version->getPanel() }}</code></a> and you are currently running version <code>{{ config('app.version') }}</code>. You can find instructions on how to update your panel <a href="https://pterodactyl.io/panel/1.0/updating.html">here</a>.
                @endif
            </div>
        </div>
    </div>
</div>
<div class="row admin-overview-resources">
    <div class="col-xs-6 col-sm-3 text-center admin-overview-resource">
        <a href="{{ $version->getDiscord() }}" class="btn btn-warning btn-block admin-overview-link">
            <i class="fa fa-fw fa-support" aria-hidden="true"></i> <span>Get Help <small>(via Discord)</small></span>
        </a>
    </div>
    <div class="col-xs-6 col-sm-3 text-center admin-overview-resource">
        <a href="https://pterodactyl.io" class="btn btn-primary btn-block admin-overview-link">
            <i class="fa fa-fw fa-link" aria-hidden="true"></i> <span>Documentation</span>
        </a>
    </div>
    <div class="clearfix visible-xs-block">&nbsp;</div>
    <div class="col-xs-6 col-sm-3 text-center admin-overview-resource">
        <a href="https://github.com/pterodactyl/panel" class="btn btn-primary btn-block admin-overview-link">
            <i class="fa fa-fw fa-github" aria-hidden="true"></i> <span>GitHub</span>
        </a>
    </div>
    <div class="col-xs-6 col-sm-3 text-center admin-overview-resource">
        <a href="{{ $version->getDonations() }}" class="btn btn-success btn-block admin-overview-link">
            <i class="fa fa-fw fa-money" aria-hidden="true"></i> <span>Support the Project</span>
        </a>
    </div>
</div>
@endsection
