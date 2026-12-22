// Copyright (c) 2015 - 2017 Dane Everitt <dane@daneeveritt.com>
//
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in all
// copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
// SOFTWARE.
$(document).ready(function() {
    $('#pNestId').select2({
        placeholder: 'Select a Nest',
    }).change();

    $('#pEggId').select2({
        placeholder: 'Select a Nest Egg',
    });

    $('#pPackId').select2({
        placeholder: 'Select a Service Pack',
    });

    $('#pNodeId').select2({
        placeholder: 'Select a Node',
    }).change();

    $('#pAllocation').select2({
        placeholder: 'Select a Default Allocation',
    });

    $('#pAllocationAdditional').select2({
        placeholder: 'Select Additional Allocations',
    });
});

let lastActiveBox = null;
$(document).on('click', function (event) {
    if (lastActiveBox !== null) {
        lastActiveBox.removeClass('box-primary');
    }

    lastActiveBox = $(event.target).closest('.box');
    lastActiveBox.addClass('box-primary');
});

$('#pNodeId').on('change', function () {
    currentNode = $(this).val();
    $.each(Pterodactyl.nodeData, function (i, v) {
        if (v.id == currentNode) {
            $('#pAllocation').html('').select2({
                data: v.allocations,
                placeholder: 'Select a Default Allocation',
            });

            updateAdditionalAllocations();
        }
    });
});

$('#pNestId').on('change', function (event) {
    $('#pEggId').html('').select2({
        data: $.map(_.get(Pterodactyl.nests, $(this).val() + '.eggs', []), function (item) {
            return {
                id: item.id,
                text: item.name,
            };
        }),
    }).change();
});

let cancelModpackProjectLookup = null;

$('#pEggId').on('change', function (event) {
    if (cancelModpackProjectLookup) {
        cancelModpackProjectLookup();
        cancelModpackProjectLookup = null;
    }

    let parentChain = _.get(Pterodactyl.nests, $('#pNestId').val(), null);
    let objectChain = _.get(parentChain, 'eggs.' + $(this).val(), null);

    const images = _.get(objectChain, 'docker_images', {})
    $('#pDefaultContainer').html('');
    const keys = Object.keys(images);
    for (let i = 0; i < keys.length; i++) {
        let opt = document.createElement('option');
        opt.value = images[keys[i]];
        opt.innerText = keys[i] + " (" + images[keys[i]] + ")";
        $('#pDefaultContainer').append(opt);
    }

    if (!_.get(objectChain, 'startup', false)) {
        $('#pStartup').val(_.get(parentChain, 'startup', 'ERROR: Startup Not Defined!'));
    } else {
        $('#pStartup').val(_.get(objectChain, 'startup'));
    }

    $('#pPackId').html('').select2({
        data: [{ id: 0, text: 'No Service Pack' }].concat(
            $.map(_.get(objectChain, 'packs', []), function (item, i) {
                return {
                    id: item.id,
                    text: item.name + ' (' + item.version + ')',
                };
            })
        ),
    });

    function escapeHtml(str) {
        var div = document.createElement('div');
        div.appendChild(document.createTextNode(str));
        return div.innerHTML;
    }

    const variableIds = {};
    $('#appendVariablesTo').html('');
    $.each(_.get(objectChain, 'variables', []), function (i, item) {
        variableIds[item.env_variable] = 'var_ref_' + item.id;

        let isRequired = (item.required === 1) ? '<span class="label label-danger">Required</span> ' : '';
        let dataAppend = ' \
            <div class="form-group col-sm-6"> \
                <label for="var_ref_' + escapeHtml(item.id) + '" class="control-label">' + isRequired + escapeHtml(item.name) + '</label> \
                <input type="text" id="var_ref_' + escapeHtml(item.id) + '" autocomplete="off" name="environment[' + escapeHtml(item.env_variable) + ']" class="form-control" value="' + escapeHtml(item.default_value) + '" /> \
                <p class="text-muted small">' + escapeHtml(item.description) + '<br /> \
                <strong>Access in Startup:</strong> <code>{{' + escapeHtml(item.env_variable) + '}}</code><br /> \
                <strong>Validation Rules:</strong> <code>' + escapeHtml(item.rules) + '</code></small></p> \
            </div> \
        ';
        $('#appendVariablesTo').append(dataAppend);
    });

    // If you receive a warning on this line, it should be fine to ignore. this function is
    // defined in "resources/views/admin/servers/new.blade.php" near the bottom of the file.
    serviceVariablesUpdated($('#pEggId').val(), variableIds);

    const lookup = Pterodactyl.modpackProjectLookup;
    if (lookup && _.get(parentChain, 'name') === lookup.nest && _.get(objectChain, 'name') === lookup.egg && variableIds.PROJECT_ID) {
        const projectInput = $('#' + variableIds.PROJECT_ID);
        const cancelProject = bindModpackProjectLookup(projectInput, lookup.url);
        const cancelFile = variableIds.VERSION
            ? bindModpackProjectLookup($('#' + variableIds.VERSION), lookup.url, projectInput)
            : null;

        cancelModpackProjectLookup = function () {
            cancelProject();
            if (cancelFile) cancelFile();
        };
    }
});

function bindModpackProjectLookup(input, url, projectInput = null) {
    const status = $('<div>', {
        id: input.attr('id') + '_lookup',
        class: 'text-muted small help-block',
        role: 'status',
    }).insertAfter(input);
    input.attr('aria-describedby', status.attr('id'));
    status.append($('<strong>').text(projectInput ? 'Version: ' : 'Modpack: '));
    const value = $('<span>').appendTo(status);

    let timer = null;
    let request = null;

    function cancel() {
        clearTimeout(timer);
        if (request) {
            request.abort();
            request = null;
        }
    }

    function lookup() {
        cancel();
        const projectId = (projectInput || input).val().trim();
        const fileId = projectInput ? input.val().trim() : null;
        if (projectId === '') {
            value.text(projectInput ? 'Please enter a Project ID first.' : 'Please enter a Project ID.');
            return;
        }
        if (projectId === 'zip') {
            value.text('Uploaded server.zip');
            return;
        }
        if (!/^[1-9][0-9]{0,18}$/.test(projectId)) {
            value.text('Enter a valid CurseForge Project ID.');
            return;
        }
        if (projectInput && fileId === '') {
            value.text('Please enter a File ID or latest.');
            return;
        }
        if (projectInput && !/^(?:[1-9][0-9]{0,18}|latest)$/.test(fileId)) {
            value.text('Enter a valid CurseForge File ID or latest.');
            return;
        }

        const failed = projectInput
            ? 'Could not look up this version. Check the Project ID and File ID or try again later.'
            : 'Could not look up this modpack. Check the Project ID or try again later.';
        value.text(projectInput ? 'Looking up version...' : 'Looking up modpack...');
        timer = setTimeout(function () {
            request = $.ajax({
                url: url,
                data: projectInput ? { project_id: projectId, file_id: fileId } : { project_id: projectId },
                dataType: 'json',
            }).done(function (data) {
                value.text(data && typeof data.name === 'string' ? data.name : failed);
            }).fail(function (xhr, textStatus) {
                if (textStatus === 'abort') {
                    return;
                }
                const messages = {
                    404: projectInput ? 'No version was found for this Project ID and File ID.' : 'No Minecraft modpack was found for this Project ID.',
                    429: 'Too many lookups. Try again shortly.',
                    503: 'CurseForge is unavailable. Check its API configuration.',
                };
                value.text(messages[xhr.status] || failed);
            });
        }, 400);
    }

    input.on('input', lookup);
    if (projectInput) projectInput.on('input', lookup);
    lookup();

    return function () {
        cancel();
        input.off('input', lookup);
        if (projectInput) projectInput.off('input', lookup);
    };
}

$('#pAllocation').on('change', function () {
    updateAdditionalAllocations();
});

function updateAdditionalAllocations() {
    let currentAllocation = $('#pAllocation').val();
    let currentNode = $('#pNodeId').val();

    $.each(Pterodactyl.nodeData, function (i, v) {
        if (v.id == currentNode) {
            let allocations = [];

            for (let i = 0; i < v.allocations.length; i++) {
                const allocation = v.allocations[i];

                if (allocation.id != currentAllocation) {
                    allocations.push(allocation);
                }
            }

            $('#pAllocationAdditional').html('').select2({
                data: allocations,
                placeholder: 'Select Additional Allocations',
            });
        }
    });
}

function initUserIdSelect(data) {
    function escapeHtml(str) {
        var div = document.createElement('div');
        div.appendChild(document.createTextNode(str));
        return div.innerHTML;
    }

    $('#pUserId').select2({
        ajax: {
            url: '/admin/users/accounts.json',
            dataType: 'json',
            delay: 250,

            data: function (params) {
                return {
                    filter: { email: params.term },
                    page: params.page,
                };
            },

            processResults: function (data, params) {
                return { results: data };
            },

            cache: true,
        },

        data: data,
        escapeMarkup: function (markup) { return markup; },
        minimumInputLength: 2,
        templateResult: function (data) {
            if (data.loading) return escapeHtml(data.text);

            return '<div class="user-block"> \
                <img class="img-circle img-bordered-xs" src="https://www.gravatar.com/avatar/' + escapeHtml(data.md5) + '?s=120" alt="User Image"> \
                <span class="username"> \
                    <a href="#">' + escapeHtml(data.name_first) + ' ' + escapeHtml(data.name_last) +'</a> \
                </span> \
                <span class="description"><strong>' + escapeHtml(data.email) + '</strong> - ' + escapeHtml(data.username) + '</span> \
            </div>';
        },
        templateSelection: function (data) {
            return '<div> \
                <span> \
                    <img class="img-rounded img-bordered-xs" src="https://www.gravatar.com/avatar/' + escapeHtml(data.md5) + '?s=120" style="height:28px;margin-top:-4px;" alt="User Image"> \
                </span> \
                <span style="padding-left:5px;"> \
                    ' + escapeHtml(data.name_first) + ' ' + escapeHtml(data.name_last) + ' (<strong>' + escapeHtml(data.email) + '</strong>) \
                </span> \
            </div>';
        }

    });
}
